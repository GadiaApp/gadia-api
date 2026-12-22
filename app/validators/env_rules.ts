import { createPrivateKey, createPublicKey } from 'node:crypto'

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
 * Accepts a base64 encoded PEM key. The header is checked first because
 * createPublicKey also accepts a private key.
 */
export function base64Pem(label: 'PRIVATE KEY' | 'PUBLIC KEY'): EnvRule {
  return (name, value) => {
    const pem = decode(name, value).toString('utf8')
    const parse = label === 'PRIVATE KEY' ? createPrivateKey : createPublicKey

    try {
      if (!pem.startsWith(`-----BEGIN ${label}-----`)) throw new Error('Wrong header')
      parse(pem)
    } catch {
      throw new Error(`"${name}" must be a base64 encoded "${label}" in PEM format`)
    }
    return value!
  }
}

/**
 * Accepts a whole number from 1. Zero is refused rather than guessed: for a
 * retention period, it could mean "keep nothing" or "keep forever".
 */
export function atLeastOne(name: string, value?: string): number | undefined {
  if (!value) return undefined

  const number = Number(value)
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`"${name}" must be a whole number of at least 1`)
  }
  return number
}
