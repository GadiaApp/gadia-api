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

export class DelegationNotFound extends Exception {
  static status = 404
  static code = 'E_DELEGATION_NOT_FOUND'
  static message = 'This loan of rights does not exist'
}
