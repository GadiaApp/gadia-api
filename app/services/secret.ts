import { createHash, createHmac, randomBytes } from 'node:crypto'
import env from '#start/env'

/**
 * Returns a random value of 256 bits, impossible to guess.
 */
export function newToken(): string {
  return randomBytes(32).toString('base64url')
}

/**
 * Fingerprint of a token: whoever reads the database cannot use it.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * Fingerprint of a value that is shorter than a token, or typed by a person.
 * Without the key of the instance, trying every value is useless.
 */
export function keyedHash(purpose: string, value: string, key = env.get('APP_KEY')): string {
  return createHmac('sha256', key).update(`${purpose}\0${value}`).digest('hex')
}
