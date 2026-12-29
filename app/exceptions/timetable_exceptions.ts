import { Exception } from '@adonisjs/core/exceptions'

export class InvalidSlots extends Exception {
  static status = 422
  static code = 'E_INVALID_SLOTS'
  static message = 'Two slots of a day cross, or one ends before it starts'
}

/**
 * Lessons of an hour and a half, for instance, when the hours are no longer cut
 */
export class LessonsTooFine extends Exception {
  static status = 409
  static code = 'E_LESSONS_TOO_FINE'
  static message = 'Some lessons last a part of an hour of lesson'

  constructor(readonly count: number) {
    super()
  }
}

/**
 * New hours would leave lessons where there is no slot any more
 */
export class LessonsOffGrid extends Exception {
  static status = 409
  static code = 'E_LESSONS_OFF_GRID'
  static message = 'Some lessons no longer fit in these hours'

  constructor(readonly count: number) {
    super()
  }
}

/**
 * For those who cannot build the timetables: it does not tell how many lessons
 */
export class HoursUsed extends Exception {
  static status = 409
  static code = 'E_HOURS_USED_BY_LESSONS'
  static message = 'Some timetables use the former hours'
}

export class TooManyLessons extends Exception {
  static status = 422
  static code = 'E_TOO_MANY_LESSONS'
  static message = 'This timetable has too many lessons'
}

export class NotDraft extends Exception {
  static status = 409
  static code = 'E_NOT_DRAFT'
  static message = 'Only a draft can be changed'
}

/**
 * The hours are not those of the grid, a lesson every other week has no week, or
 * a lesson would leave those that move with it
 */
export class InvalidPlace extends Exception {
  static status = 422
  static code = 'E_INVALID_PLACE'
  static message = 'This lesson cannot go there'
}

export class LessonLocked extends Exception {
  static status = 409
  static code = 'E_LESSON_LOCKED'
  static message = 'A locked lesson does not move'
}

export class NotPlaced extends Exception {
  static status = 409
  static code = 'E_NOT_PLACED'
  static message = 'Only a lesson that has a place can be locked'
}

/**
 * The same lesson twice in a link, or hours that do not follow each other
 */
export class InvalidRule extends Exception {
  static status = 422
  static code = 'E_INVALID_RULE'
  static message = 'This constraint contradicts itself'
}

export class TimetableOver extends Exception {
  static status = 409
  static code = 'E_TIMETABLE_OVER'
  static message = 'The last day of this timetable is in the past'
}

/**
 * The published timetable goes on after the new one: its last weeks would have
 * no lessons any more
 */
export class LessonsAfterwards extends Exception {
  static status = 409
  static code = 'E_LESSONS_AFTERWARDS'
  static message = 'The published timetable ends after this one'
}

export class WeeksMissing extends Exception {
  static status = 409
  static code = 'E_WEEKS_MISSING'
  static message = 'Some lessons need the weeks A and B, which are not all chosen'
}

export class ConflictsLeft extends Exception {
  static status = 409
  static code = 'E_CONFLICTS_LEFT'
  static message = 'Some conflicts are neither solved nor accepted'
}
