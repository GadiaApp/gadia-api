import { Exception } from '@adonisjs/core/exceptions'
import type { Proof } from '#contracts/mfa'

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

export class MfaMissing extends Exception {
  static status = 409
  static code = 'E_MFA_MISSING'
  static message = 'This account has no second step'
}

export class MfaCompulsory extends Exception {
  static status = 409
  static code = 'E_MFA_COMPULSORY'
  static message = 'Your work at the school needs a second step'
}

export class MfaNotOffered extends Exception {
  static status = 403
  static code = 'E_MFA_NOT_OFFERED'
  static message = 'Pupils have no second step'
}

export class ProofRequired extends Exception {
  static status = 403
  static code = 'E_PROOF_REQUIRED'
  static message = 'Prove who you are first'

  constructor(readonly needs: Proof) {
    super()
  }
}
