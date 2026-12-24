import { randomInt } from 'node:crypto'

/**
 * Neither 0 nor O, neither 1 nor I: a printed code has a single reading
 */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/**
 * Makes a code of several groups, such as "7KQM-2XFH". Each sign is worth 5 bits.
 */
export function newPrintedCode(groups: number, size: number): string {
  const letter = () => ALPHABET[randomInt(ALPHABET.length)]
  const group = () => Array.from({ length: size }, letter).join('')
  return Array.from({ length: groups }, group).join('-')
}

/**
 * Forgets the capitals, the spaces and the dashes, that people type as they wish
 */
export const readPrintedCode = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, '')
