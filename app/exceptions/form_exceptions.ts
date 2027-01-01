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
 * It no longer receives any sheet
 */
export class FormClosed extends Exception {
  static status = 409
  static code = 'E_FORM_CLOSED'
  static message = 'This form is closed'
}

/**
 * A scan is being read, or some sheets still wait for a person
 */
export class FormBusy extends Exception {
  static status = 409
  static code = 'E_FORM_BUSY'
  static message = 'Something still waits in this form'
}

export class ScanTooLarge extends Exception {
  static status = 413
  static code = 'E_SCAN_TOO_LARGE'
  static message = 'This scan is too large'
}

/**
 * No sheet of this form starts with this number, or not one that the person follows
 */
export class SheetNotFound extends Exception {
  static status = 404
  static code = 'E_SHEET_NOT_FOUND'
  static message = 'No sheet has this number'
}

/**
 * Not an answer that the sheet offers, or not as many as it asks for
 */
export class AnswerRefused extends Exception {
  static status = 422
  static code = 'E_ANSWER_REFUSED'
  static message = 'This is not an answer to this form'
}

/**
 * Some pupils already had another choice: somebody has to say which one to keep
 */
export class ChoicesDiffer extends Exception {
  static status = 409
  static code = 'E_CHOICES_DIFFER'
  static message = 'Some pupils already have another choice'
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
