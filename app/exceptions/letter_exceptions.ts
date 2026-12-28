import { Exception } from '@adonisjs/core/exceptions'

/**
 * A letter about a threshold needs a month, and an invitation needs a day and a place
 */
export class LetterIncomplete extends Exception {
  static status = 422
  static code = 'E_LETTER_INCOMPLETE'
  static message = 'This kind of letter needs more to be written'
}

export class LetterNotFound extends Exception {
  static status = 404
  static code = 'E_LETTER_NOT_FOUND'
  static message = 'This letter does not exist, or is out of reach'
}
