interface Named {
  firstName: string
  lastName: string
  usageName?: string | null
}

const MAX_LENGTH = 60

/**
 * Letters that Unicode does not split into a plain letter and an accent
 */
const LETTERS: Record<string, string> = {
  œ: 'oe',
  æ: 'ae',
  ß: 'ss',
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ı: 'i',
}

const trimHyphens = (text: string) => text.replace(/^-+|-+$/g, '')

/**
 * Returns a text in lowercase, without its accents.
 */
export function withoutAccents(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[œæßøłđðþı]/g, (letter) => LETTERS[letter])
}

const simplify = (name: string) => trimHyphens(withoutAccents(name).replace(/[^a-z-]/g, ''))

/**
 * Returns the login of a person before any number, such as "helene.dupont". It
 * never contains a digit, so that a number can follow it.
 */
export function loginBase({ firstName, lastName, usageName }: Named): string {
  const parts = [firstName, usageName || lastName].map(simplify).filter((part) => part !== '')
  const login = parts.join('.').slice(0, MAX_LENGTH)
  return login.replace(/[.-]+$/, '') || 'user'
}

/**
 * Reads a login as people type it: a phone adds a capital letter or a space,
 * and many write their accents. PostgreSQL refuses invisible characters.
 */
export function normalizeLogin(typed: string): string {
  return withoutAccents(typed).replace(/[\s\p{C}]/gu, '')
}
