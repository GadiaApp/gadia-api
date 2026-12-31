import { Exception } from '@adonisjs/core/exceptions'

/**
 * This server has no key of Météo-France: whoever runs it sets one with the "gadia" command
 */
export class WeatherMissing extends Exception {
  static status = 409
  static code = 'E_WEATHER_MISSING'
  static message = 'This server has no key for the weather'
}

export class WeatherKeyRefused extends Exception {
  static status = 502
  static code = 'E_WEATHER_KEY_REFUSED'
  static message = 'Météo-France refuses the key of this server'
}

export class WeatherBusy extends Exception {
  static status = 503
  static code = 'E_WEATHER_BUSY'
  static message = 'This key has asked Météo-France too many times'
}

export class WeatherUnreachable extends Exception {
  static status = 503
  static code = 'E_WEATHER_UNREACHABLE'
  static message = 'Météo-France does not answer as expected'
}

export class TownNotFound extends Exception {
  static status = 404
  static code = 'E_TOWN_NOT_FOUND'
  static message = 'This town does not exist'
}

export class TownsUnavailable extends Exception {
  static status = 503
  static code = 'E_TOWNS_UNAVAILABLE'
  static message = 'The list of the towns cannot be read'
}
