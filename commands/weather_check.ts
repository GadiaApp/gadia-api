import { DateTime } from 'luxon'
import { BaseCommand } from '@adonisjs/core/ace'
import {
  WeatherBusy,
  WeatherKeyRefused,
  WeatherMissing,
  WeatherUnreachable,
} from '#exceptions/weather_exceptions'
import { weatherClient } from '#services/weather/town_weather'

/**
 * Read by the `gadia` command: a word stays the same when a sentence changes
 */
const REASONS = [
  { problem: WeatherMissing, reason: 'missing' },
  { problem: WeatherKeyRefused, reason: 'key' },
  { problem: WeatherBusy, reason: 'busy' },
  { problem: WeatherUnreachable, reason: 'connection' },
]

/**
 * Any place of the model works: the school may not have chosen its town yet
 */
const PARIS = { latitude: 48.86, longitude: 2.35 }

export default class WeatherCheck extends BaseCommand {
  static commandName = 'weather:check'
  static description = 'Check that Météo-France accepts the key of this server'
  static options = { startApp: true }

  async run() {
    try {
      const client = weatherClient()
      if (!client) throw new WeatherMissing()
      await client.findRun(PARIS, DateTime.utc().startOf('hour'))
    } catch (error) {
      const known = REASONS.find(({ problem }) => error instanceof problem)
      if (!known || !(error instanceof Error)) throw error
      throw new Error(`${known.reason}: ${error.message}`)
    }
    this.logger.log('OK')
  }
}
