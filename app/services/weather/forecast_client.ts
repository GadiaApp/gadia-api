import { DateTime } from 'luxon'
import { WeatherBusy, WeatherKeyRefused, WeatherUnreachable } from '#exceptions/weather_exceptions'
import { publicFetch } from '#services/public_fetch'

export interface Place {
  latitude: number
  longitude: number
}

export interface Hour {
  /**
   * In degrees Celsius
   */
  temperature: number

  /**
   * Part of the sky, from 0 to 100
   */
  clouds: number

  /**
   * In millimetres, during the hour that follows
   */
  rain: number

  /**
   * What falls, with the codes of Météo-France
   */
  rainKind: number
}

const HOURS_BETWEEN_RUNS = 3

/**
 * A run comes out about four hours after its time. Beyond this many, the service is broken.
 */
const MOST_RUNS = 5
const ZERO_CELSIUS = 273.15

const FIELDS = {
  temperature: { name: 'TEMPERATURE__SPECIFIC_HEIGHT_LEVEL_ABOVE_GROUND', height: 2 },
  clouds: { name: 'TOTAL_CLOUD_COVER__GROUND_OR_WATER_SURFACE' },
  rain: { name: 'TOTAL_PRECIPITATION__GROUND_OR_WATER_SURFACE', span: '_PT1H' },
  rainKind: { name: 'PRECIPITATION_TYPE_60_MIN__GROUND_OR_WATER_SURFACE' },
} as const satisfies Record<string, { name: string; height?: number; span?: string }>

type Field = { name: string; height?: number; span?: string }

const writeTime = (time: DateTime) => time.toUTC().toFormat("yyyy-MM-dd'T'HH:mm:ss'Z'")

/**
 * For one place, the answer is a text with a single number, whatever the format that is asked.
 */
export function readValue(answer: string): number {
  const found = /<gml:tupleList>\s*(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s*<\/gml:tupleList>/i.exec(
    answer
  )
  if (!found) throw new WeatherUnreachable()
  return Number(found[1])
}

/**
 * Asks Météo-France for the forecast of the AROME model at one place. The model is calculated again
 * every three hours: the last run is asked first.
 */
export default class ForecastClient {
  constructor(private readonly settings: { url: string; key: string }) {}

  /**
   * Last run that covers this hour
   */
  async findRun(place: Place, hour: DateTime): Promise<DateTime> {
    const now = DateTime.utc().startOf('hour')
    let run = now.minus({ hours: now.hour % HOURS_BETWEEN_RUNS })
    for (let count = 0; count < MOST_RUNS; count++) {
      const value = await this.ask(FIELDS.rain, place, run, hour.plus({ hours: 1 }))
      if (value !== null) return run
      run = run.minus({ hours: HOURS_BETWEEN_RUNS })
    }
    throw new WeatherUnreachable()
  }

  async readHour(place: Place, run: DateTime, hour: DateTime): Promise<Hour> {
    const next = hour.plus({ hours: 1 })
    const [kelvins, clouds, rain, rainKind] = await Promise.all([
      this.ask(FIELDS.temperature, place, run, hour),
      this.ask(FIELDS.clouds, place, run, hour),
      this.ask(FIELDS.rain, place, run, next),
      this.ask(FIELDS.rainKind, place, run, next),
    ])
    if (kelvins === null || clouds === null || rain === null || rainKind === null) {
      throw new WeatherUnreachable()
    }
    return { temperature: kelvins - ZERO_CELSIUS, clouds, rain, rainKind }
  }

  /**
   * Null when this run, or this hour of it, does not exist
   */
  private async ask(
    { name, height, span = '' }: Field,
    { latitude, longitude }: Place,
    run: DateTime,
    time: DateTime
  ) {
    const url = new URL(`${this.settings.url}/GetCoverage`)
    const values: [string, string][] = [
      ['service', 'WCS'],
      ['version', '2.0.1'],
      ['coverageid', `${name}___${writeTime(run).replaceAll(':', '.')}${span}`],
      ['subset', `time(${writeTime(time)})`],
      ['subset', `lat(${latitude.toFixed(2)})`],
      ['subset', `long(${longitude.toFixed(2)})`],
      ['format', 'image/tiff'],
    ]
    if (height) values.push(['subset', `height(${height})`])
    for (const [key, value] of values) url.searchParams.append(key, value)

    const answer = await publicFetch(url, { headers: { apikey: this.settings.key } }).catch(() => {
      throw new WeatherUnreachable()
    })
    if (answer.status === 404) return null
    if (answer.status === 401 || answer.status === 403) throw new WeatherKeyRefused()
    if (answer.status === 429) throw new WeatherBusy()
    if (answer.status !== 200) throw new WeatherUnreachable()
    return readValue(await answer.text())
  }
}
