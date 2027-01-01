import { Exception } from '@adonisjs/core/exceptions'
import { OutsideFailure } from '#exceptions/outside_failure'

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

/**
 * The official calendars did not answer, or no longer have the same form
 */
export class OfficialCalendarUnreachable extends OutsideFailure {
  static code = 'E_OFFICIAL_CALENDAR_UNREACHABLE'
  static message = 'The official calendar cannot be read for the moment'

  constructor(options?: ErrorOptions) {
    super(undefined, options)
  }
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

/**
 * The same person appears twice in a course, on dates that cross
 */
export class TeachingOverlap extends Exception {
  static status = 422
  static code = 'E_TEACHING_OVERLAP'
  static message = 'Somebody teaches this course twice on the same day'
}

/**
 * Says the same thing for a pupil, a person out of reach and an unknown one
 */
export class TeacherRefused extends Exception {
  static status = 422
  static code = 'E_TEACHER_REFUSED'
  static message = 'One of these people cannot teach here'
}

/**
 * A right that was lent never gives something that stays after the loan
 */
export class LastingGain extends Exception {
  static status = 403
  static code = 'E_LASTING_GAIN'
  static message = 'A lent right does not give you pupils that you would keep'

  constructor(readonly targetId: string | null = null) {
    super()
  }
}

/**
 * A pupil cannot both leave and be placed after their departure
 */
export class DepartureAhead extends Exception {
  static status = 409
  static code = 'E_DEPARTURE_AHEAD'
  static message = 'This pupil is about to leave: cancel the departure first'
}

/**
 * A person without any link is no longer seen as a pupil
 */
export class LastEnrolment extends Exception {
  static status = 409
  static code = 'E_LAST_ENROLMENT'
  static message = 'This pupil would have no class nor group left: choose a last day'
}

/**
 * A part cannot be chosen on its own, have parts, nor belong to two subjects
 */
export class PartRefused extends Exception {
  static status = 422
  static code = 'E_PART_REFUSED'
  static message = 'This subject cannot be a part of this one'
}

/**
 * Its lessons would lose their classes: the timetable has to be deleted first
 */
export class YearHasTimetable extends Exception {
  static status = 409
  static code = 'E_YEAR_HAS_TIMETABLE'
  static message = 'This year already has a timetable'
}
