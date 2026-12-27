import { Exception } from '@adonisjs/core/exceptions'

/**
 * Same answer for an address that never existed and for one that ended
 */
export class CalendarNotFound extends Exception {
  static status = 404
  static code = 'E_CALENDAR_NOT_FOUND'
  static message = 'This calendar does not exist'
}
