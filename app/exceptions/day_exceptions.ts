import { Exception } from '@adonisjs/core/exceptions'
import type { DayClash } from '#services/day_changes/snapshot'

export class LessonNotFound extends Exception {
  static status = 404
  static code = 'E_LESSON_NOT_FOUND'
  static message = 'This lesson does not exist, or is out of reach'
}

/**
 * Only the management corrects what has already taken place
 */
export class LessonBegun extends Exception {
  static status = 409
  static code = 'E_LESSON_BEGUN'
  static message = 'This lesson has already begun'
}

export class LessonCancelled extends Exception {
  static status = 409
  static code = 'E_LESSON_CANCELLED'
  static message = 'A cancelled lesson has to be restored first'
}

export class LessonClash extends Exception {
  static status = 409
  static code = 'E_LESSON_CLASH'
  static message = 'Somebody or a room is already taken at this time'

  constructor(readonly clashes: DayClash[]) {
    super()
  }
}

/**
 * The room of this lesson is decided by the school, or this one has not the type that was planned
 */
export class RoomTypeRefused extends Exception {
  static status = 409
  static code = 'E_ROOM_TYPE'
  static message = 'This room is not one that the teacher can choose for this lesson'
}

/**
 * The typical week no longer has this lesson at its first time
 */
export class NothingToRestore extends Exception {
  static status = 409
  static code = 'E_NOTHING_TO_RESTORE'
  static message = 'The timetable no longer has this lesson at this time'
}

export class AbsenceNotFound extends Exception {
  static status = 404
  static code = 'E_ABSENCE_NOT_FOUND'
  static message = 'This absence does not exist, or is out of reach'
}

export class AbsenceOverlap extends Exception {
  static status = 409
  static code = 'E_ABSENCE_OVERLAP'
  static message = 'This absence crosses another one'
}

export class AbsenceTooLong extends Exception {
  static status = 422
  static code = 'E_ABSENCE_PERIOD'
  static message = 'This absence ends before it starts, or lasts too long'
}

export class BookingNotFound extends Exception {
  static status = 404
  static code = 'E_BOOKING_NOT_FOUND'
  static message = 'This booking does not exist, or is out of reach'
}

/**
 * A lesson, another booking or a closure already has the room
 */
export class BookingClash extends Exception {
  static status = 409
  static code = 'E_BOOKING_CLASH'
  static message = 'This room or equipment is already taken at this time'
}

/**
 * A booking fits in one day, and is not over yet
 */
export class BookingTooLong extends Exception {
  static status = 422
  static code = 'E_BOOKING_PERIOD'
  static message = 'This period is already over, or lasts too long'
}
