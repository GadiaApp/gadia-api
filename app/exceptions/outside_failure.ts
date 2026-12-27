import { Exception } from '@adonisjs/core/exceptions'

/**
 * Another service failed, not Gadia. Its code and its message are shown to the
 * person, unlike those of the other failures: they never quote what the service
 * answered.
 */
export class OutsideFailure extends Exception {
  static status = 503
}
