import { Exception } from '@adonisjs/core/exceptions'

export class LessonNotBegun extends Exception {
  static status = 409
  static code = 'E_LESSON_NOT_BEGUN'
  static message = 'The roll call opens with the lesson'
}

export class LessonCalled extends Exception {
  static status = 409
  static code = 'E_LESSON_CALLED'
  static message = 'The pupils of this lesson were already called'
}

/**
 * After the day of the lesson, its teacher can still send the first list, but not change it
 */
export class RollCallFinished extends Exception {
  static status = 409
  static code = 'E_ROLL_CALL_FINISHED'
  static message = 'The roll call of this past lesson is already finished'
}

/**
 * A list that comes after the day of the lesson was made on this day, or the clock of the
 * device is wrong: it could be about other pupils
 */
export class RollCallOtherDay extends Exception {
  static status = 409
  static code = 'E_ROLL_CALL_OTHER_DAY'
  static message = 'This list was not made on the day of the lesson'
}

/**
 * The device has changed hands since the list was made
 */
export class OtherPerson extends Exception {
  static status = 409
  static code = 'E_OTHER_PERSON'
  static message = 'This list was made by somebody else'
}

/**
 * Only somebody who follows every pupil of a lesson says that all were called
 */
export class RollCallPartial extends Exception {
  static status = 409
  static code = 'E_ROLL_CALL_PARTIAL'
  static message = 'Some pupils of this lesson are out of your reach'
}

export class SendingKnown extends Exception {
  static status = 409
  static code = 'E_SENDING_KNOWN'
  static message = 'This identifier was already used for something else'
}

export class ArrivalInvalid extends Exception {
  static status = 422
  static code = 'E_ARRIVAL_INVALID'
  static message = 'The pupil does not arrive during this absence'
}

export class AttendanceInvalid extends Exception {
  static status = 422
  static code = 'E_ATTENDANCE_INVALID'
  static message = 'A delay or an exit does not fit in the lesson'
}

/**
 * A roll call or a colleague has changed one of the absences since they were read
 */
export class AbsenceChanged extends Exception {
  static status = 409
  static code = 'E_ABSENCE_CHANGED'
  static message = 'One of these absences has changed'
}

export class AbsenceReasonMissing extends Exception {
  static status = 422
  static code = 'E_ABSENCE_REASON_MISSING'
  static message = 'An absence is only accepted with a reason'
}

export class AbsenceReasonRefused extends Exception {
  static status = 422
  static code = 'E_ABSENCE_REASON_REFUSED'
  static message = 'The school does not use this reason'
}

export class AbsenceDecided extends Exception {
  static status = 409
  static code = 'E_ABSENCE_DECIDED'
  static message = 'The school has already decided on this absence'
}

export class StatementNotFound extends Exception {
  static status = 404
  static code = 'E_STATEMENT_NOT_FOUND'
  static message = 'This message or its document does not exist, or is out of reach'
}

export class DocumentKindRefused extends Exception {
  static status = 422
  static code = 'E_DOCUMENT_KIND'
  static message = 'The document must be a PDF, or a PNG, JPEG or WebP image'
}

export class DocumentTooLarge extends Exception {
  static status = 422
  static code = 'E_DOCUMENT_SIZE'
  static message = 'The document must not be larger than 10 MB'
}

export class DocumentKnown extends Exception {
  static status = 409
  static code = 'E_DOCUMENT_KNOWN'
  static message = 'This message already has a document'
}

/**
 * Somebody has gained or lost their access since the list was read
 */
export class RecipientsChanged extends Exception {
  static status = 409
  static code = 'E_RECIPIENTS_CHANGED'
  static message = 'The people to warn are not the same any more'
}

export class DocumentsFull extends Exception {
  static status = 409
  static code = 'E_DOCUMENTS_FULL'
  static message = 'This person has already sent too many documents'
}

export class ExemptionOverlap extends Exception {
  static status = 409
  static code = 'E_EXEMPTION_OVERLAP'
  static message = 'This pupil is already exempted from this subject on some of these days'
}

export class ExemptionNotFound extends Exception {
  static status = 404
  static code = 'E_PUPIL_NOT_FOUND'
  static message = 'This exemption does not exist'
}
