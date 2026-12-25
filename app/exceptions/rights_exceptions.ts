import { Exception } from '@adonisjs/core/exceptions'

export class RightNotOwned extends Exception {
  static status = 403
  static code = 'E_RIGHT_NOT_OWNED'
  static message = 'Only the rights of your own work can be lent'
}

export class RightNotLendable extends Exception {
  static status = 422
  static code = 'E_RIGHT_NOT_LENDABLE'
  static message = 'This right cannot be lent'
}

export class BorrowerRefused extends Exception {
  static status = 422
  static code = 'E_BORROWER_REFUSED'
  static message = 'Rights can only be lent to another member of the staff'
}

export class LoanExists extends Exception {
  static status = 409
  static code = 'E_LOAN_EXISTS'
  static message = 'This right is already lent to this person on some of these days'
}

export class DelegationNotFound extends Exception {
  static status = 404
  static code = 'E_DELEGATION_NOT_FOUND'
  static message = 'This loan of rights does not exist'
}

export class RightMissing extends Exception {
  static status = 403
  static code = 'E_RIGHT_MISSING'
  static message = 'You do not have this right'
}

/**
 * Says the same thing for a pupil out of reach and one who does not exist
 */
export class PupilNotFound extends Exception {
  static status = 404
  static code = 'E_PUPIL_NOT_FOUND'
  static message = 'This pupil does not exist'
}

export class GroupNotFound extends Exception {
  static status = 404
  static code = 'E_GROUP_NOT_FOUND'
  static message = 'This class or group does not exist'

  constructor(readonly groupId: string | null = null) {
    super()
  }
}

export class SettingNotFound extends Exception {
  static status = 404
  static code = 'E_SETTING_NOT_FOUND'
  static message = 'This setting does not exist'
}
