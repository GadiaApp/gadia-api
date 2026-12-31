import type { HttpContext } from '@adonisjs/core/http'
import { Duration } from 'luxon'
import security from '#config/security'
import { CODE_WAIT, type SignInStep } from '#contracts/mfa'
import { sessionLimits, type Role } from '#contracts/session'
import { LINK_LIFETIME, REQUEST_LIFETIME } from '#contracts/sign_in'
import { readSource } from '#services/request_source'
import type { Browser } from '#services/sign_in_service'

type Cookie = 'session' | 'device' | 'display' | 'entry' | 'link'

const DEVICE_LIFETIME = '180 days'

/**
 * The longest that a browser accepts. It starts again while the display is used.
 */
const DISPLAY_LIFETIME = '400 days'

/**
 * Only the exact host can write a cookie with this prefix, and only over HTTPS:
 * another site of the same domain cannot plant one.
 */
const nameOf = (cookie: Cookie) => `${security.cookies.secure ? '__Host-' : ''}gadia_${cookie}`

function read({ request }: HttpContext, cookie: Cookie): string | null {
  const value = request.plainCookie(nameOf(cookie), { encoded: false })
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * Without a lifetime, the browser forgets the cookie when it is closed.
 */
function write(
  { response }: HttpContext,
  cookie: Cookie,
  value: string,
  maxAge: string | number | undefined
) {
  response.plainCookie(nameOf(cookie), value, {
    encode: false,
    path: '/',
    domain: '',
    httpOnly: true,
    sameSite: 'lax',
    secure: security.cookies.secure,
    maxAge,
  })
}

export const readSessionToken = (ctx: HttpContext) => read(ctx, 'session')

export function forgetSession(ctx: HttpContext) {
  write(ctx, 'session', '', -1)
}

/**
 * Ties a request sent to an identity provider to this browser: nobody can finish the
 * sign-in of somebody else. It crosses the site of the provider, hence "lax".
 */
export const readEntryToken = (ctx: HttpContext) => read(ctx, 'entry')

export function writeEntryToken(ctx: HttpContext, token: string) {
  write(ctx, 'entry', token, Duration.fromObject(REQUEST_LIFETIME).as('seconds'))
}

/**
 * Somebody whom a provider knows, sealed, until their account is linked
 */
export const readLinkToken = (ctx: HttpContext) => read(ctx, 'link')

export function writeLinkToken(ctx: HttpContext, token: string) {
  write(ctx, 'link', token, Duration.fromObject(LINK_LIFETIME).as('seconds'))
}

export function forgetLinkToken(ctx: HttpContext) {
  if (readLinkToken(ctx)) write(ctx, 'link', '', -1)
}

export const readDisplayToken = (ctx: HttpContext) => read(ctx, 'display')

export function writeDisplayToken(ctx: HttpContext, token: string) {
  write(ctx, 'display', token, DISPLAY_LIFETIME)
}

export function readBrowser(ctx: HttpContext, isShared: boolean): Browser {
  return { device: read(ctx, 'device'), isShared, ...readSource(ctx) }
}

interface SignedIn {
  token: string

  /**
   * Missing while the browser is not trusted yet
   */
  deviceToken: string | null
  isShared: boolean
  roles: Role[]
  step: SignInStep
}

/**
 * The lifetime depends on the roles: it is the same for everybody while the code
 * is awaited, or it would tell who the account belongs to.
 */
function lifetimeOf({ isShared, roles, step }: SignedIn) {
  if (isShared) return undefined
  if (step === 'code') return Duration.fromObject(CODE_WAIT).as('seconds')
  return sessionLimits(roles, false).total.as('seconds')
}

export function writeCookies(ctx: HttpContext, signedIn: SignedIn) {
  const { token, deviceToken } = signedIn
  write(ctx, 'session', token, lifetimeOf(signedIn))
  if (deviceToken) write(ctx, 'device', deviceToken, DEVICE_LIFETIME)
}
