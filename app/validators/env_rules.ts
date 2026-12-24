import { X509Certificate } from 'node:crypto'
import { isIP } from 'node:net'
import { LOCAL_RANGES } from '#services/client_address'

type EnvRule = (name: string, value?: string) => string

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

function decode(name: string, value?: string) {
  if (!value) throw new Error(`Missing environment variable "${name}"`)
  if (!BASE64.test(value)) {
    throw new Error(`"${name}" must be a base64 value on a single line`)
  }
  return Buffer.from(value, 'base64')
}

/**
 * Accepts a base64 encoded secret of exactly the given number of bytes.
 * Errors name the variable, never its value.
 */
export function base64Key(bytes: number): EnvRule {
  return (name, value) => {
    const { length } = decode(name, value)
    if (length !== bytes) {
      throw new Error(`"${name}" must contain ${bytes} bytes, got ${length}`)
    }
    return value!
  }
}

/**
 * Accepts one or several base64 encoded certificates. Every one is read: a cut
 * file would otherwise only fail later, at the first connection. They are
 * refused when nothing uses them, since the connection would then be in clear.
 */
export function base64Certificates(isUsed: () => boolean) {
  return (name: string, value?: string): string | undefined => {
    if (!value) return undefined
    if (!isUsed()) throw new Error(`"${name}" is only used with DB_SSL=on`)

    const pem = decode(name, value).toString('utf8')
    try {
      for (const certificate of pem.split(/(?=-----BEGIN )/)) new X509Certificate(certificate)
    } catch {
      throw new Error(`"${name}" must be base64 encoded certificates in PEM format`)
    }
    return value
  }
}

/**
 * Accepts the public address of the instance, and returns it without a final
 * slash. Gadia always answers at the root of its address.
 */
export function publicUrl(name: string, value?: string): string {
  const url = value && URL.canParse(value) ? new URL(value) : undefined
  const isOrigin =
    url !== undefined &&
    ['http:', 'https:'].includes(url.protocol) &&
    [url.username, url.password, url.search, url.hash].every((part) => part === '') &&
    url.pathname === '/'
  if (!isOrigin) {
    throw new Error(
      `"${name}" must be an address such as https://gadia.example.org, without a path or a password`
    )
  }
  return url.origin
}

/**
 * Accepts a whole number from 1. Zero is refused rather than guessed: as a
 * limit, it would refuse every request.
 */
export function atLeastOne(name: string, value?: string): number | undefined {
  if (!value) return undefined

  const number = Number(value)
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`"${name}" must be a whole number of at least 1`)
  }
  return number
}

/**
 * Accepts from 6 to 12 months, the time that the CNIL recommends for logs.
 */
export function logRetention(name: string, value?: string): number | undefined {
  if (!value) return undefined

  const days = Number(value)
  if (!Number.isInteger(days) || days < 183 || days > 366) {
    throw new Error(`"${name}" must be a whole number of days from 183 to 366`)
  }
  return days
}

/**
 * Accepts a time zone known to Node.js. An empty TZ gives an unusable zone,
 * hence the fallback.
 */
export function timeZone(name: string, value?: string): string {
  if (!value) return 'UTC'

  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
  } catch {
    throw new Error(`"${name}" must be a time zone such as Europe/Paris`)
  }
  return value
}

/**
 * Accepts the proxies allowed to announce the address of a client: names of
 * local ranges, addresses or CIDR ranges, separated by commas.
 */
export function trustedProxies(name: string, value?: string): string[] {
  if (!value) return ['loopback']

  const proxies = value.split(',').map((proxy) => proxy.trim())
  const invalid = proxies.find((proxy) => !isProxy(proxy))
  if (invalid !== undefined) {
    throw new Error(
      `"${name}" must list addresses, ranges, "loopback", "linklocal" or "uniquelocal", got "${invalid}"`
    )
  }
  return proxies
}

/**
 * Refuses the IPv6 forms of an IPv4 address, to be written as IPv4, and a /0
 * range, which would trust everyone.
 */
function isProxy(proxy: string) {
  if (LOCAL_RANGES.includes(proxy)) return true

  const [address, prefix, ...rest] = proxy.split('/')
  const version = isIP(address)
  if (version === 0 || rest.length > 0) return false

  if (version === 6 && address.includes('.')) return false
  if (/^::ffff:/i.test(address)) return false
  if (prefix === undefined) return true

  const length = Number(prefix)
  return /^\d+$/.test(prefix) && length >= 1 && length <= (version === 4 ? 32 : 128)
}
