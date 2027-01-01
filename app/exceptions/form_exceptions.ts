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
 * Nobody is in these classes, or the form was never printed for them
 */
export class NothingToPrint extends Exception {
  static status = 409
  static code = 'E_NOTHING_TO_PRINT'
  static message = 'There is no sheet to print'
}
