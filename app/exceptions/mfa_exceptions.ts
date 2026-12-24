import { Exception } from '@adonisjs/core/exceptions'

export class WrongSecondStep extends Exception {
  static status = 401
  static code = 'E_WRONG_SECOND_STEP'
  static message = 'This code is wrong, expired or already used'
}

/**
 * The session waits for a code, or for a second step to be set up
 */
export class MfaRequired extends Exception {
  static status = 403
  static code = 'E_MFA_REQUIRED'
  static message = 'Finish signing in first'
}

export class MfaExists extends Exception {
  static status = 409
  static code = 'E_MFA_EXISTS'
  static message = 'This account already has a second step'
}
