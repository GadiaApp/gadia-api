import { Exception } from '@adonisjs/core/exceptions'

export class ImageKindRefused extends Exception {
  static status = 422
  static code = 'E_IMAGE_KIND'
  static message = 'The logo must be a PNG, JPEG or WebP image'
}

export class ImageTooLarge extends Exception {
  static status = 422
  static code = 'E_IMAGE_SIZE'
  static message = 'The logo must not be larger than 1 MB'
}

export class LogoNotFound extends Exception {
  static status = 404
  static code = 'E_LOGO_NOT_FOUND'
  static message = 'This logo does not exist'
}
