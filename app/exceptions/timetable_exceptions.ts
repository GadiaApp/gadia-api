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
