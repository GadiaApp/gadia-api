import { Exception } from '@adonisjs/core/exceptions'

export class StructureNotFound extends Exception {
  static status = 404
  static code = 'E_STRUCTURE_NOT_FOUND'
  static message = 'This part of the school does not exist'
}

export class NameTaken extends Exception {
  static status = 409
  static code = 'E_NAME_TAKEN'
  static message = 'This name is already used'
}

export class CodeTaken extends Exception {
  static status = 409
  static code = 'E_CODE_TAKEN'
  static message = 'This code is already used'
}

export class InUse extends Exception {
  static status = 409
  static code = 'E_IN_USE'
  static message = 'Something still uses it'
}

export class ReferenceNotFound extends Exception {
  static status = 422
  static code = 'E_REFERENCE_NOT_FOUND'
  static message = 'Something that this change refers to does not exist'
}

export class ChangedMeanwhile extends Exception {
  static status = 409
  static code = 'E_CHANGED_MEANWHILE'
  static message = 'Somebody else has changed this in the meantime'
}

export class SiteRequired extends Exception {
  static status = 422
  static code = 'E_SITE_REQUIRED'
  static message = 'The school has several sites: choose one'
}

export class YearsOverlap extends Exception {
  static status = 409
  static code = 'E_YEARS_OVERLAP'
  static message = 'Another school year already covers a part of these dates'
}

export class YearOver extends Exception {
  static status = 409
  static code = 'E_YEAR_OVER'
  static message = 'A school year that is over cannot be changed'
}

export class InvalidPeriod extends Exception {
  static status = 422
  static code = 'E_INVALID_PERIOD'
  static message = 'These dates are reversed or too far apart'
}

export class OutOfYear extends Exception {
  static status = 422
  static code = 'E_OUT_OF_YEAR'
  static message = 'These dates are outside the school year'
}

export class TermsOverlap extends Exception {
  static status = 422
  static code = 'E_TERMS_OVERLAP'
  static message = 'Two terms cover the same day'
}

export class LevelTaken extends Exception {
  static status = 409
  static code = 'E_LEVEL_TAKEN'
  static message = 'One of these levels already follows another plan'
}
