import { Exception } from '@adonisjs/core/exceptions'

export class InvalidSlots extends Exception {
  static status = 422
  static code = 'E_INVALID_SLOTS'
  static message = 'Two slots of a day cross, or one ends before it starts'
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
