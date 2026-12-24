import type { HttpContext } from '@adonisjs/core/http'
import security from '#config/security'
import { sessionLimits, type Role } from '#contracts/session'
import { readSource } from '#services/request_source'
import type { Browser } from '#services/sign_in_service'

type Cookie = 'session' | 'device'

const DEVICE_LIFETIME = '180 days'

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
}

export function writeCookies(ctx: HttpContext, signedIn: SignedIn) {
  const { token, deviceToken, isShared, roles } = signedIn
  const lifetime = isShared ? undefined : sessionLimits(roles, false).total.as('seconds')
  write(ctx, 'session', token, lifetime)
  if (deviceToken) write(ctx, 'device', deviceToken, DEVICE_LIFETIME)
}
