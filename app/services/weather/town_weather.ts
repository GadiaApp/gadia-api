import { DateTime } from 'luxon'
import config from '@adonisjs/core/services/config'
import SchoolSettings from '#models/school_settings'
import LatestValue from '#services/latest_value'
import ForecastClient, { type Hour, type Place } from '#services/weather/forecast_client'

const ZONE = 'Europe/Paris'
const LATER_HOURS = [12, 17]
const LIMITS = { freshMs: 30 * 60_000, longestMs: 3 * 3_600_000 }

const LEAST_RAIN = 0.1
const FEW_CLOUDS = 25
const MANY_CLOUDS = 75

/**
 * Codes of Météo-France for what falls white: snow, alone or with rain
 */
const SNOW = new Set([5, 6, 7, 193, 205, 206, 207, 213])

export type Sky = 'sun' | 'bright' | 'cloud' | 'rain' | 'snow'

export interface WeatherMoment {
  /**
   * Hour of the day, or null for now
   */
  hour: number | null
  sky: Sky
  temperature: number
}

export interface TownWeather {
  isAvailable: boolean
  town: string | null
  readAt: string | null
  moments: WeatherMoment[]
}

export function skyOf({ clouds, rain, rainKind }: Hour): Sky {
  if (rain >= LEAST_RAIN) return SNOW.has(rainKind) ? 'snow' : 'rain'
  if (clouds < FEW_CLOUDS) return 'sun'
  return clouds < MANY_CLOUDS ? 'bright' : 'cloud'
}

interface Forecast {
  day: string
  hours: { hour: number; isNow: boolean; sky: Sky; temperature: number }[]
}

async function readForecast(client: ForecastClient, place: Place): Promise<Forecast> {
  const now = DateTime.now().setZone(ZONE).startOf('hour')
  const later = LATER_HOURS.filter((hour) => hour > now.hour).map((hour) => now.set({ hour }))
  const run = await client.findRun(place, now)
  const hours = await Promise.all(
    [now, ...later].map(async (time) => {
      const read = await client.readHour(place, run, time)
      return {
        ...{ hour: time.hour, isNow: time.equals(now), sky: skyOf(read) },
        temperature: Math.round(read.temperature),
      }
    })
  )
  return { day: now.toISODate()!, hours }
}

const forecasts = new Map<string, LatestValue<Forecast>>()

export function hasWeather() {
  return config.get<string | null>('weather.key', null) !== null
}

export function weatherClient() {
  const key = config.get<string | null>('weather.key', null)
  return key ? new ForecastClient({ url: config.get<string>('weather.url'), key }) : null
}

/**
 * Weather of the town of the school. What is over leaves the display, even when nothing newer came.
 */
export async function readTownWeather(): Promise<TownWeather> {
  const client = weatherClient()
  const settings = await SchoolSettings.first()
  const town = settings?.weatherTown ?? null
  const [latitude, longitude] = [settings?.weatherLatitude, settings?.weatherLongitude]
  const nothing = { isAvailable: false, town, readAt: null, moments: [] }
  if (!client || !town || typeof latitude !== 'number' || typeof longitude !== 'number') {
    return nothing
  }

  const name = `${latitude} ${longitude}`
  const latest = forecasts.get(name) ?? new LatestValue<Forecast>('The weather', LIMITS)
  forecasts.set(name, latest)
  const known = latest.get(async () => ({
    value: await readForecast(client, { latitude, longitude }),
    at: Date.now(),
  }))
  const now = DateTime.now().setZone(ZONE)
  if (!known || known.value.day !== now.toISODate()) return nothing
  return {
    isAvailable: true,
    town,
    readAt: new Date(known.at).toISOString(),
    moments: known.value.hours
      .filter(({ isNow, hour }) => isNow || hour > now.hour)
      .map(({ hour, isNow, sky, temperature }) => ({
        hour: isNow ? null : hour,
        sky,
        temperature,
      })),
  }
}

/**
 * Ends once the weather that is being asked has come
 */
export const settledWeather = () => Promise.all([...forecasts.values()].map((one) => one.settled()))
