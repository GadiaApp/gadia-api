import { Exception } from '@adonisjs/core/exceptions'

export class MailUnset extends Exception {
  static status = 409
  static code = 'E_MAIL_UNSET'
  static message = 'This school does not send mail'
}

export class WrongEmailCode extends Exception {
  static status = 422
  static code = 'E_WRONG_EMAIL_CODE'
  static message = 'This code is wrong, expired or already used'
}
