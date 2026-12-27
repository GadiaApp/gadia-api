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

export class AttendanceInvalid extends Exception {
  static status = 422
  static code = 'E_ATTENDANCE_INVALID'
  static message = 'A delay or an exit does not fit in the lesson'
}
