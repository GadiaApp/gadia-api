import { Exception } from '@adonisjs/core/exceptions'

/**
 * Nobody has chosen anything, or a chosen subject has no size for its groups
 */
export class ElectivesBlocked extends Exception {
  static status = 409
  static code = 'E_ELECTIVES_BLOCKED'
  static message = 'Something is missing to make these groups'
}

/**
 * The smallest size of a group is above the largest one
 */
export class SizesRefused extends Exception {
  static status = 422
  static code = 'E_SIZES_REFUSED'
  static message = 'The smallest size is above the largest one'
}

/**
 * Its pupils need another place first
 */
export class GroupNotEmpty extends Exception {
  static status = 409
  static code = 'E_GROUP_NOT_EMPTY'
  static message = 'This group has pupils'
}

/**
 * The pupil would have two groups at the same time, a full one, or not the subjects that they
 * chose
 */
export class MoveRefused extends Exception {
  static status = 422
  static code = 'E_MOVE_REFUSED'
  static message = 'These groups do not suit this pupil'
}

/**
 * The same two pupils already have a wish: it has to be changed instead
 */
export class WishExists extends Exception {
  static status = 409
  static code = 'E_WISH_EXISTS'
  static message = 'These two pupils already have a wish'
}

/**
 * The level has no class or no pupil yet
 */
export class ClassesBlocked extends Exception {
  static status = 409
  static code = 'E_CLASSES_BLOCKED'
  static message = 'Something is missing to make these classes'
}
