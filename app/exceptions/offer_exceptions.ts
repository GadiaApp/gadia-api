import { Exception } from '@adonisjs/core/exceptions'

export class OffersOff extends Exception {
  static status = 409
  static code = 'E_OFFERS_OFF'
  static message = 'This school does not offer its lessons to the teachers'
}

export class OfferNotFound extends Exception {
  static status = 404
  static code = 'E_OFFER_NOT_FOUND'
  static message = 'This lesson was not offered to this person'
}

export class OfferTaken extends Exception {
  static status = 409
  static code = 'E_OFFER_TAKEN'
  static message = 'Another teacher has already taken this lesson'
}

/**
 * The lesson has changed since, or whoever offered it can no longer decide
 */
export class OfferGone extends Exception {
  static status = 409
  static code = 'E_OFFER_GONE'
  static message = 'This offer no longer holds'
}
