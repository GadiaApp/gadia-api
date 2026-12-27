import { Exception } from '@adonisjs/core/exceptions'

/**
 * Says the same thing for a display that was never linked and one that was
 * removed: it goes back to its code
 */
export class DisplayUnlinked extends Exception {
  static status = 401
  static code = 'E_DISPLAY_UNLINKED'
  static message = 'This display is not linked'
}

export class DisplayLinked extends Exception {
  static status = 409
  static code = 'E_DISPLAY_LINKED'
  static message = 'This display is already linked'
}

export class DisplayCodeRefused extends Exception {
  static status = 422
  static code = 'E_DISPLAY_CODE'
  static message = 'This code is wrong or too old'
}

export class DisplayNotFound extends Exception {
  static status = 404
  static code = 'E_DISPLAY_NOT_FOUND'
  static message = 'This display does not exist'
}

/**
 * The number of panels is not the one of the layout, a kind of panel does not
 * exist, or its settings are wrong
 */
export class DisplayContentRefused extends Exception {
  static status = 422
  static code = 'E_DISPLAY_CONTENT'
  static message = 'This display cannot show this'
}

/**
 * Every visitor would read these names: only the management decides it
 */
export class AbsencesRefused extends Exception {
  static status = 403
  static code = 'E_DISPLAY_ABSENCES'
  static message = 'Only the management can show the absent teachers'
}

export class MessageNotFound extends Exception {
  static status = 404
  static code = 'E_DISPLAY_MESSAGE_NOT_FOUND'
  static message = 'This message does not exist'
}

export class MessageOver extends Exception {
  static status = 409
  static code = 'E_DISPLAY_MESSAGE_OVER'
  static message = 'This message is already over'
}

export class MessageDates extends Exception {
  static status = 422
  static code = 'E_DISPLAY_MESSAGE_DATES'
  static message = 'A message ends after its start, and after now'
}

export class DisplayImageTooLarge extends Exception {
  static status = 422
  static code = 'E_DISPLAY_IMAGE_SIZE'
  static message = 'The image must not be larger than 5 MB'
}

export class DisplayImageNotFound extends Exception {
  static status = 404
  static code = 'E_DISPLAY_IMAGE_NOT_FOUND'
  static message = 'This image does not exist'
}
