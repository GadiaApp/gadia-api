import { Exception } from '@adonisjs/core/exceptions'

export class PhotoRefused extends Exception {
  static status = 422
  static code = 'E_PHOTO_KIND'
  static message = 'The photo must be a JPEG image of 350 by 450 pixels'
}

export class PhotoTooLarge extends Exception {
  static status = 422
  static code = 'E_PHOTO_SIZE'
  static message = 'The photo must not be larger than 200 kB'
}

export class PhotoNotAllowed extends Exception {
  static status = 409
  static code = 'E_PHOTO_NOT_ALLOWED'
  static message = 'The family has refused the photo of this pupil'
}
