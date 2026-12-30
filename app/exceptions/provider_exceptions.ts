import { Exception } from '@adonisjs/core/exceptions'
import { OutsideFailure } from '#exceptions/outside_failure'

/**
 * Neither error keeps its cause: it can contain a code, a token or the secret.
 */
export class ProviderUnreachable extends OutsideFailure {
  static code = 'E_PROVIDER_UNREACHABLE'
  static message = 'The identity provider does not answer'
}

export class ProviderRefused extends Exception {
  static status = 401
  static code = 'E_PROVIDER_REFUSED'
  static message = 'The answer of the identity provider is refused'
}
