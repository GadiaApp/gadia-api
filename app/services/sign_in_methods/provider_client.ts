import { createRemoteJWKSet, customFetch as keyFetch, jwtVerify, type JWTPayload } from 'jose'
import type { DateTime } from 'luxon'
import {
  allowInsecureRequests,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  buildEndSessionUrl,
  calculatePKCECodeChallenge,
  type ClientAuth,
  ClientSecretPost,
  Configuration,
  customFetch,
  discovery,
  enableNonRepudiationChecks,
  genericGrantRequest,
} from 'openid-client'
import config from '@adonisjs/core/services/config'
import {
  NoticeRefused,
  ProviderRefused,
  ProviderUnreachable,
} from '#exceptions/provider_exceptions'
import { publicFetch } from '#services/sign_in_methods/public_fetch'
import { keyedHash } from '#services/secret'

export interface ProviderKeys {
  issuer: string
  clientId: string
  clientSecret: string
}

export interface ProviderAccess extends ProviderKeys {
  id: string
  name: string
  updatedAt: DateTime
}

/**
 * All that Gadia reads of what a provider says
 */
export interface Outsider {
  subject: string

  /**
   * Session of the provider, when it tells it
   */
  sessionId: string | null

  /**
   * Shown once to somebody who links their account, to avoid a mistake. It is written
   * nowhere, and decides nothing.
   */
  shownName: string | null
}

/**
 * What a provider says when somebody signs out there
 */
export interface SignOutNotice {
  id: string
  subject: string | null
  sessionId: string | null
  expiresAt: Date
}

export type CheckOutcome = 'found' | 'unreachable' | 'wrong_answer'

const ALGORITHM = 'RS256'
const TIMEOUT_SECONDS = 5
const LONGEST_NAME = 100
const KEPT_FOR_MS = 60 * 60 * 1000

/**
 * Failures of the library that say that the server does not work, rather than that
 * it refuses
 */
const BROKEN = new Set([
  'OAUTH_TIMEOUT',
  'OAUTH_ABORT',
  'OAUTH_PARSE_ERROR',
  'OAUTH_RESPONSE_IS_NOT_JSON',
  'OAUTH_RESPONSE_IS_NOT_CONFORM',
])

/**
 * Never a code: it only shows that the secret is accepted
 */
const FALSE_CODE = 'gadia-check'

const codeOf = (error: unknown) => String((error as { code?: unknown } | null)?.code ?? '')
const isAnswer = (error: unknown) => codeOf(error).startsWith('OAUTH_')
const isBroken = (error: unknown) => !isAnswer(error) || BROKEN.has(codeOf(error))

function readName(name: unknown): string | null {
  if (typeof name !== 'string') return null
  return (
    name
      .replaceAll(/\p{Cc}/gu, ' ')
      .trim()
      .slice(0, LONGEST_NAME) || null
  )
}

const encode = (value: string) => new URLSearchParams({ '': value }).toString().slice(1)

/**
 * Leaves "-", "_" and "." as they are, as the standard allows: a server that does
 * not decode the header would otherwise refuse an ordinary identifier.
 */
const secretInHeader =
  ({ clientId, clientSecret }: ProviderKeys): ClientAuth =>
  (_server, _client, _body, headers) => {
    const pair = `${encode(clientId)}:${encode(clientSecret)}`
    headers.set('authorization', `Basic ${Buffer.from(pair).toString('base64')}`)
  }

/**
 * The library trusts an identity that comes straight from the server, without
 * looking at its signature. It is always checked here.
 */
async function discover(keys: ProviderKeys): Promise<Configuration> {
  const isLocal = config.get<boolean>('identity.allowsLocalProvider', false)
  const metadata = { id_token_signed_response_alg: ALGORITHM }
  const found = await discovery(new URL(keys.issuer), keys.clientId, metadata, undefined, {
    [customFetch]: publicFetch as typeof fetch,
    timeout: TIMEOUT_SECONDS,
    execute: isLocal ? [allowInsecureRequests] : [],
  })
  const server = found.serverMetadata()
  const methods = server.token_endpoint_auth_methods_supported ?? ['client_secret_basic']
  const usesBody =
    !methods.includes('client_secret_basic') && methods.includes('client_secret_post')
  const auth = usesBody ? ClientSecretPost(keys.clientSecret) : secretInHeader(keys)

  const ready = new Configuration(server, keys.clientId, metadata, auth)
  ready[customFetch] = publicFetch as typeof fetch
  ready.timeout = TIMEOUT_SECONDS
  if (isLocal) allowInsecureRequests(ready)
  enableNonRepudiationChecks(ready)
  return ready
}

interface Known {
  version: number
  until: number
  ready: Promise<Configuration>
  keys?: ReturnType<typeof createRemoteJWKSet>
}

const known = new Map<string, Known>()

/**
 * Keeps what a provider says about itself for an hour, unless its settings change.
 */
function configurationOf(access: ProviderAccess): Promise<Configuration> {
  const version = access.updatedAt.toMillis()
  const kept = known.get(access.id)
  if (kept?.version === version && kept.until > Date.now()) return kept.ready

  const ready = discover(access)
  const row: Known = { version, until: Date.now() + KEPT_FOR_MS, ready }
  known.set(access.id, row)
  ready.catch(() => {
    if (known.get(access.id) === row) known.delete(access.id)
  })
  return ready
}

/**
 * Keys of a provider, to check its notices. They are read again when one is unknown, at most
 * every half minute.
 */
async function keysOf(access: ProviderAccess) {
  const ready = await configurationOf(access)
  const row = known.get(access.id)
  const address = ready.serverMetadata().jwks_uri
  if (!address) throw new ProviderUnreachable()
  const keys =
    row?.keys ??
    createRemoteJWKSet(new URL(address), {
      [keyFetch]: publicFetch,
      timeoutDuration: TIMEOUT_SECONDS * 1000,
    })
  if (row) row.keys = keys
  return keys
}

const SIGN_OUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout'
const NOTICE_AGE_SECONDS = 5 * 60
const RECEIPT_SECONDS = 10 * 60

const textOf = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)

/**
 * An identity has a nonce, and a notice has none: neither can pass for the other.
 */
function describeNotice({ nonce, events, jti, sub, sid, iat = 0, exp = 0 }: JWTPayload) {
  const isSignOut = typeof events === 'object' && events !== null && SIGN_OUT_EVENT in events
  const [id, subject, sessionId] = [textOf(jti), textOf(sub), textOf(sid)]
  if (nonce !== undefined || !isSignOut || !id || !(subject || sessionId)) {
    throw new NoticeRefused()
  }
  const expiresAt = new Date(Math.max(exp, iat + RECEIPT_SECONDS) * 1000)
  return { id, subject, sessionId, expiresAt }
}

/**
 * Failures of the key library that come from the network or from the keys
 */
const isKeyFailure = (error: unknown) => {
  const code = codeOf(error)
  return code === 'ERR_JWKS_TIMEOUT' || code === 'ERR_JOSE_GENERIC' || !code.startsWith('ERR_J')
}

/**
 * Both come from the state, that is random and used once: nothing more has to be
 * kept, and nobody guesses them without the key of the instance.
 */
const nonceOf = (state: string) => keyedHash('sign-in-nonce', state)
const verifierOf = (state: string) => keyedHash('sign-in-verifier', state)

/**
 * Talks to an identity provider with OpenID Connect. No other file knows the
 * library.
 */
export default class ProviderClient {
  constructor(private access: ProviderAccess) {}

  /**
   * Returns the page of the provider where the person signs in.
   */
  async startUrl(state: string, returnUrl: string): Promise<string> {
    try {
      const ready = await configurationOf(this.access)
      const hasProof = ready.serverMetadata().supportsPKCE()
      return buildAuthorizationUrl(ready, {
        redirect_uri: returnUrl,
        scope: 'openid',
        state,
        nonce: nonceOf(state),
        ...(hasProof && {
          code_challenge: await calculatePKCECodeChallenge(verifierOf(state)),
          code_challenge_method: 'S256',
        }),
      }).href
    } catch {
      throw new ProviderUnreachable()
    }
  }

  /**
   * Returns the address where a person signs out of the provider, or null when it has none
   * or does not answer: nobody waits for it to leave Gadia.
   */
  async signOutUrl(returnUrl: string): Promise<string | null> {
    try {
      const ready = await configurationOf(this.access)
      if (!ready.serverMetadata().end_session_endpoint) return null
      return buildEndSessionUrl(ready, { post_logout_redirect_uri: returnUrl }).href
    } catch {
      return null
    }
  }

  /**
   * Checks what the provider sends by itself. It is refused after a few minutes: it could be
   * an old one that somebody sends again.
   */
  async readNotice(token: string): Promise<SignOutNotice> {
    const { issuer, clientId: audience } = this.access
    try {
      const { payload } = await jwtVerify(token, await keysOf(this.access), {
        ...{ issuer, audience, algorithms: [ALGORITHM] },
        requiredClaims: ['iat', 'jti'],
        maxTokenAge: NOTICE_AGE_SECONDS,
        clockTolerance: 30,
      })
      return describeNotice(payload)
    } catch (error) {
      if (error instanceof NoticeRefused || error instanceof ProviderUnreachable) throw error
      throw isKeyFailure(error) ? new ProviderUnreachable() : new NoticeRefused()
    }
  }

  /**
   * Exchanges the code of the address for an identity, and checks it.
   */
  async finish(currentUrl: URL, state: string): Promise<Outsider> {
    try {
      const ready = await configurationOf(this.access)
      const hasProof = ready.serverMetadata().supportsPKCE()
      const answer = await authorizationCodeGrant(ready, currentUrl, {
        expectedState: state,
        expectedNonce: nonceOf(state),
        idTokenExpected: true,
        pkceCodeVerifier: hasProof ? verifierOf(state) : undefined,
      })
      const { sub: subject, sid, name } = answer.claims()!
      const sessionId = typeof sid === 'string' ? sid : null
      return { subject, sessionId, shownName: readName(name) }
    } catch (error) {
      throw isBroken(error) ? new ProviderUnreachable() : new ProviderRefused()
    }
  }
}

/**
 * Tells whether a provider answers and accepts the secret. Refusing a false code
 * means that the secret was right; any other refusal is about the secret.
 */
export async function checkAccess(keys: ProviderKeys): Promise<CheckOutcome> {
  let ready: Configuration
  try {
    ready = await discover(keys)
  } catch (error) {
    const isMute = !isAnswer(error) || codeOf(error) === 'OAUTH_TIMEOUT'
    return isMute ? 'unreachable' : 'wrong_answer'
  }
  try {
    const attempt = { code: FALSE_CODE, redirect_uri: new URL('/', keys.issuer).href }
    await genericGrantRequest(ready, 'authorization_code', attempt)
    return 'wrong_answer'
  } catch (error) {
    return (error as { error?: unknown }).error === 'invalid_grant' ? 'found' : 'wrong_answer'
  }
}
