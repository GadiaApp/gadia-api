import { Exception } from '@adonisjs/core/exceptions'

export class OverlappingLink extends Exception {
  static status = 409
  static code = 'E_LINK_OVERLAP'
  static message = 'Another link already covers a part of these dates'
}

export class InvalidLinkDates extends Exception {
  static status = 422
  static code = 'E_LINK_DATES'
  static message = 'These dates are reversed, already gone, or outside the school year'
}

export class LinkNotFound extends Exception {
  static status = 404
  static code = 'E_LINK_NOT_FOUND'
  static message = 'This person, group or link does not exist'
}

export class SelfGuardian extends Exception {
  static status = 422
  static code = 'E_LINK_SELF'
  static message = 'A pupil cannot be their own guardian'
}

export class AccountExists extends Exception {
  static status = 409
  static code = 'E_ACCOUNT_EXISTS'
  static message = 'This person already has an account'
}

export class PersonNotFound extends Exception {
  static status = 404
  static code = 'E_PERSON_NOT_FOUND'
  static message = 'This person does not exist'
}
