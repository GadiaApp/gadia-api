import { Exception } from '@adonisjs/core/exceptions'

/**
 * The national catalogue does not answer, or not as expected
 */
export class CatalogueUnavailable extends Exception {
  static status = 503
  static code = 'E_CATALOGUE_UNAVAILABLE'
  static message = 'The catalogue of the transit networks cannot be read'
}

export class NetworkNotFound extends Exception {
  static status = 404
  static code = 'E_NETWORK_NOT_FOUND'
  static message = 'This transit network does not exist'
}

export class NetworkKnown extends Exception {
  static status = 409
  static code = 'E_NETWORK_KNOWN'
  static message = 'The school already follows this transit network'
}

export class TooManyNetworks extends Exception {
  static status = 409
  static code = 'E_TOO_MANY_NETWORKS'
  static message = 'The school already follows as many networks as it can'
}

export class StationNotFound extends Exception {
  static status = 404
  static code = 'E_STATION_NOT_FOUND'
  static message = 'A station does not exist in this network'
}

export class TooManyStations extends Exception {
  static status = 409
  static code = 'E_TOO_MANY_STATIONS'
  static message = 'The school already follows as many stations as it can'
}
