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

function simplify(name: string) {
  const plain = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[œæßøłđðþı]/g, (letter) => LETTERS[letter])
    .replace(/[^a-z-]/g, '')
  return trimHyphens(plain)
}

/**
 * Returns the login of a person before any number, such as "helene.dupont". It
 * never contains a digit, so that a number can follow it.
 */
export function loginBase({ firstName, lastName, usageName }: Named): string {
  const parts = [firstName, usageName || lastName].map(simplify).filter((part) => part !== '')
  const login = parts.join('.').slice(0, MAX_LENGTH)
  return login.replace(/[.-]+$/, '') || 'user'
}
