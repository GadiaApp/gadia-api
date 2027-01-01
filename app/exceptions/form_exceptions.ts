import { Exception } from '@adonisjs/core/exceptions'

/**
 * The level has no subject to choose yet, or fewer than the pupils have to choose
 */
export class FormIncomplete extends Exception {
  static status = 409
  static code = 'E_FORM_INCOMPLETE'
  static message = 'The level has not enough subjects to choose'
}

/**
 * The answers do not hold on one page, in large letters or at all
 */
export class TooManyAnswers extends Exception {
  static status = 422
  static code = 'E_TOO_MANY_ANSWERS'
  static message = 'This form has too many answers for one page'
}

/**
 * What is on paper no longer changes
 */
export class FormPrinted extends Exception {
  static status = 409
  static code = 'E_FORM_PRINTED'
  static message = 'This form is already printed'
}

/**
 * Everybody in these classes already has a sheet, or the form was never printed
 */
export class NothingToPrint extends Exception {
  static status = 409
  static code = 'E_NOTHING_TO_PRINT'
  static message = 'There is no sheet to print'
}

/**
 * The person follows nobody in this class. The attempt is logged with it.
 */
export class ClassNotFollowed extends Exception {
  static status = 404
  static code = 'E_CLASS_NOT_FOLLOWED'
  static message = 'You follow nobody in this class'

  constructor(readonly classId: string) {
    super()
  }
}

/**
 * The pupils choose before the year starts: a form is erased soon after
 */
export class YearStarted extends Exception {
  static status = 409
  static code = 'E_YEAR_STARTED'
  static message = 'This year has already started'
}
