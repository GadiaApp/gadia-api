/**
 * Codes of 6 digits that change every 30 seconds, as in RFC 6238. The options
 * are those that every authentication application understands.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const SECRET_BYTES = 20
const STEP_MS = 30_000

const toBits = (value: number, length: number) => value.toString(2).padStart(length, '0')

export function newSecret(): string {
  const bits = [...randomBytes(SECRET_BYTES)].map((byte) => toBits(byte, 8)).join('')
  return bits
    .match(/.{5}/g)!
    .map((group) => BASE32[Number.parseInt(group, 2)])
    .join('')
}

function decode(secret: string): Buffer {
  const bits = [...secret].map((letter) => toBits(BASE32.indexOf(letter), 5)).join('')
  return Buffer.from(bits.match(/.{8}/g)!.map((byte) => Number.parseInt(byte, 2)))
}

export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = createHmac('sha1', decode(secret)).update(counter).digest()
  const offset = digest[digest.length - 1] & 15
  const value = digest.readUInt32BE(offset) & 0x7fffffff
  return String(value % 1_000_000).padStart(6, '0')
}

/**
 * Returns the step whose code was typed, or null. The clock of a phone is never
 * exact: the steps just before and just after are accepted.
 */
export function matchingStep(secret: string, code: string, now: number): number | null {
  if (!/^\d{6}$/.test(code)) return null

  const current = Math.floor(now / STEP_MS)
  const typed = Buffer.from(code)
  const steps = [current, current - 1, current + 1].filter((step) => step >= 0)
  const matches = steps.filter((step) => timingSafeEqual(Buffer.from(codeAt(secret, step)), typed))
  return matches[0] ?? null
}
