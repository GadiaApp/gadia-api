import { Exception } from '@adonisjs/core/exceptions'

export class SessionNotFound extends Exception {
  static status = 404
  static code = 'E_SESSION_NOT_FOUND'
  static message = 'This session does not exist'
}
