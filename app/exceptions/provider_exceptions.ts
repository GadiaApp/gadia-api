import { Exception } from '@adonisjs/core/exceptions'
import { OutsideFailure } from '#exceptions/outside_failure'

/**
 * Neither error keeps its cause: it can contain a code, a token or the secret.
 */
export class ProviderUnreachable extends OutsideFailure {
  static code = 'E_PROVIDER_UNREACHABLE'
  static message = 'The identity provider does not answer'
}

export class ProviderNotFound extends Exception {
  static status = 404
  static code = 'E_PROVIDER_NOT_FOUND'
  static message = 'This identity provider does not exist'
}

export class ProviderExists extends Exception {
  static status = 409
  static code = 'E_PROVIDER_EXISTS'
  static message = 'Another identity provider has this address'
}

/**
 * The same name of a person means somebody else at another address
 */
export class ProviderLinked extends Exception {
  static status = 409
  static code = 'E_PROVIDER_LINKED'
  static message = 'Accounts are linked to this address: add another provider instead'
}

/**
 * A secret only goes to the address that it was typed for
 */
export class SecretNeeded extends Exception {
  static status = 422
  static code = 'E_SECRET_NEEDED'
  static message = 'Type the secret again for this address'
}

export class NoPendingLink extends Exception {
  static status = 404
  static code = 'E_NO_PENDING_LINK'
  static message = 'Nobody waits to link an account in this browser: come from the provider again'
}

export class NoticeRefused extends Exception {
  static status = 400
  static code = 'E_NOTICE_REFUSED'
  static message = 'This notice is refused'
}

export class LinkNotFound extends Exception {
  static status = 404
  static code = 'E_LINK_NOT_FOUND'
  static message = 'This account has no such link'
}

export class IdentityTaken extends Exception {
  static status = 409
  static code = 'E_IDENTITY_TAKEN'
  static message = 'This identity already opens another account'
}

/**
 * Two people use the same browser: linking would mix them
 */
export class SomebodyElse extends Exception {
  static status = 409
  static code = 'E_SOMEBODY_ELSE'
  static message = 'Somebody else is signed in here: sign out first'
}

/**
 * The proof is right, and the account also needs the code of its second step
 */
export class SecondStepNeeded extends Exception {
  static status = 401
  static code = 'E_SECOND_STEP_NEEDED'
  static message = 'Add the code of the second step'
}

/**
 * Says how many attempts are left: the same for an unknown login
 */
export class WrongLinkProof extends Exception {
  static status = 401
  static code = 'E_WRONG_LINK_PROOF'
  static message = 'This login does not go with this code or this password'

  constructor(readonly remaining: number) {
    super()
  }
}

/**
 * Only told to whoever has both the login and the code
 */
export class CodeExpired extends Exception {
  static status = 401
  static code = 'E_CODE_EXPIRED'
  static message = 'This code is right, but too old'

  constructor(readonly expiredAt: string) {
    super()
  }
}

export class OnlyWayIn extends Exception {
  static status = 409
  static code = 'E_ONLY_WAY_IN'
  static message =
    'This provider is the only way into some spaces: choose another one or close them'

  constructor(readonly count: number) {
    super()
  }
}

export class AdminNeedsGadia extends Exception {
  static status = 422
  static code = 'E_ADMIN_NEEDS_GADIA'
  static message = 'The administrators always keep their Gadia account'
}

export class ProviderUnknown extends Exception {
  static status = 422
  static code = 'E_PROVIDER_UNKNOWN'
  static message = 'This identity provider does not exist or is off'
}

export class ProviderRefused extends Exception {
  static status = 401
  static code = 'E_PROVIDER_REFUSED'
  static message = 'The answer of the identity provider is refused'
}
