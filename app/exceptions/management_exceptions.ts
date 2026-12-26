import { Exception } from '@adonisjs/core/exceptions'

/**
 * Refusal about one person, whose identifier goes to the log
 */
export abstract class PersonRefused extends Exception {
  constructor(readonly personId: string) {
    super()
  }
}

/**
 * Says the same thing for a person out of reach and one who does not exist
 */
export class PersonOutOfReach extends PersonRefused {
  static status = 404
  static code = 'E_PERSON_NOT_FOUND'
  static message = 'This person does not exist'
}

export class StaffAccount extends PersonRefused {
  static status = 403
  static code = 'E_STAFF_ACCOUNT'
  static message = 'Only an administrator manages the people who work at the school'
}

export class OutOfScope extends PersonRefused {
  static status = 403
  static code = 'E_OUT_OF_SCOPE'
  static message = 'This account also shows a pupil that you cannot see'
}

export class OwnFamily extends PersonRefused {
  static status = 403
  static code = 'E_OWN_FAMILY'
  static message = 'A colleague must do this for you and your family'
}

export class AccountDisabled extends PersonRefused {
  static status = 409
  static code = 'E_ACCOUNT_DISABLED'
  static message = 'This account is disabled'
}

export class AccountNotFound extends PersonRefused {
  static status = 404
  static code = 'E_ACCOUNT_NOT_FOUND'
  static message = 'This person has no account'
}

export class BirthDateRefused extends Exception {
  static status = 422
  static code = 'E_BIRTH_DATE'
  static message = 'Only a pupil has a birth date'
}

export class PersonChoice extends Exception {
  static status = 422
  static code = 'E_PERSON_CHOICE'
  static message = 'Give either a known person or a new one'
}

export class LastAdmin extends Exception {
  static status = 409
  static code = 'E_LAST_ADMIN'
  static message = 'The school would have no administrator left'
}

export class LevelsRefused extends Exception {
  static status = 422
  static code = 'E_ROLE_LEVELS'
  static message = 'Only the school life can be limited to some levels'
}

export class NationalNumberTaken extends Exception {
  static status = 409
  static code = 'E_NATIONAL_NUMBER_TAKEN'
  static message = 'Another person already has this national number'
}

export class BirthDateInvalid extends Exception {
  static status = 422
  static code = 'E_BIRTH_DATE_INVALID'
  static message = 'A pupil is born before today'
}

/**
 * The reader cannot see this pupil, only that somebody else has to look
 */
export class PupilElsewhere extends PersonRefused {
  static status = 409
  static code = 'E_PUPIL_ELSEWHERE'
  static message = 'A pupil you cannot see has the same name and birth date'
}
