import { randomBytes } from 'node:crypto'

/**
 * Digits and capitals, without the letters that look like digits
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const FORMAT = 'G1'
const LENGTH = 26

/**
 * Draws the number of a sheet: 128 bits that nobody can guess, written with 26 characters. It is
 * drawn for this sheet only, and is never the identifier of anybody.
 */
export function drawSheetNumber(): string {
  let value = BigInt(`0x${randomBytes(16).toString('hex')}`)
  let text = ''
  for (let index = 0; index < LENGTH; index++) {
    text = ALPHABET[Number(value % 32n)] + text
    value /= 32n
  }
  return text
}

/**
 * What the QR code says: its format, the number and the page. These 29 characters are the most that
 * the smallest suitable code can hold.
 */
export const writeCode = (number: string, page = 1) => `${FORMAT}${number}${ALPHABET[page]}`

/**
 * Reads the number in a QR code, or nothing when it is not one of ours.
 */
export const parseCode = (text: string): string | null =>
  /^G1([0-7][0-9A-HJKMNP-TV-Z]{25})[1-9A-HJKMNP-TV-Z]$/.exec(text)?.[1] ?? null

/**
 * The start of the number, that a person can read and type.
 */
export const shortNumber = (number: string) => `${number.slice(0, 4)}-${number.slice(4, 8)}`
