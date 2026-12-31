import { Exception } from '@adonisjs/core/exceptions'
import type { FieldError } from '#exceptions/handler'
import type { PasswordProblem } from '#services/password_service'

export class SessionNotFound extends Exception {
  static status = 404
  static code = 'E_SESSION_NOT_FOUND'
  static message = 'This session does not exist'
}

/**
 * Says the same thing for an unknown login, a wrong password and an account
 * that cannot be used
 */
export class WrongCredentials extends Exception {
  static status = 401
  static code = 'E_WRONG_CREDENTIALS'
  static message = 'This login or this password is wrong'
}

export class WrongCode extends Exception {
  static status = 401
  static code = 'E_WRONG_CODE'
  static message = 'This code is wrong, expired or already used'
}

export class TooManyAttempts extends Exception {
  static status = 429
  static code = 'E_TOO_MANY_ATTEMPTS'
  static message = 'Too many attempts: wait before the next one'

  headers: Record<string, string>

  /**
   * @param retryAfter Time to wait, in seconds
   */
  constructor(retryAfter: number) {
    super()
    this.headers = { 'Retry-After': String(retryAfter) }
  }
}

const PROBLEMS: Record<PasswordProblem, string> = {
  too_short: 'The password must have at least 12 characters',
  too_long: 'The password must have at most 128 characters',
  too_common: 'This password is too common',
  contains_name: 'The password must not contain a name or the login',
}

export class WeakPassword extends Exception {
  static status = 422
  static code = 'E_WEAK_PASSWORD'
  static message = 'This password is refused'

  fields: FieldError[]

  constructor(field: string, problem: PasswordProblem) {
    super()
    this.fields = [{ field, rule: problem, message: PROBLEMS[problem] }]
  }
}

export class SignedOut extends Exception {
  static status = 401
  static code = 'E_SIGNED_OUT'
  static message = 'Sign in first'
}

/**
 * Whoever finds a session left open cannot make it last
 */
export class DeviceTooLate extends Exception {
  static status = 409
  static code = 'E_DEVICE_TOO_LATE'
  static message = 'This can only be said just after coming from a provider'
}

export class PasswordNotAllowed extends Exception {
  static status = 403
  static code = 'E_PASSWORD_NOT_ALLOWED'
  static message = 'The school opens the spaces of this person without a Gadia password'
}

export class SpaceClosed extends Exception {
  static status = 403
  static code = 'E_SPACE_CLOSED'
  static message = 'The school does not open this space in this way'
}

export class WrongOrigin extends Exception {
  static status = 403
  static code = 'E_WRONG_ORIGIN'
  static message = 'This request comes from another site'
}
