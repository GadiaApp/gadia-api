import { Exception } from '@adonisjs/core/exceptions'

export class WrongSecondStep extends Exception {
  static status = 401
  static code = 'E_WRONG_SECOND_STEP'
  static message = 'This code is wrong, expired or already used'
}

export class MfaExists extends Exception {
  static status = 409
  static code = 'E_MFA_EXISTS'
  static message = 'This account already has a second step'
}
