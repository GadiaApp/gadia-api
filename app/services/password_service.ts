import { readFileSync } from 'node:fs'
import app from '@adonisjs/core/services/app'
import hash from '@adonisjs/core/services/hash'
import { withoutAccents } from '#services/login_name'
import { newToken } from '#services/secret'

export type PasswordProblem = 'too_short' | 'too_long' | 'too_common' | 'contains_name'

interface Owner {
  firstName: string
  lastName: string
  usageName?: string | null
}

const MIN_LENGTH = 12
const MAX_LENGTH = 128

/**
 * Shorter names, such as "Li", are found by chance in many passwords
 */
const MIN_NAME_LENGTH = 4

let commonPasswords: Set<string> | undefined
let unusableHash: Promise<string> | undefined

/**
 * Also finds a common word followed by digits or signs, such as
 * "motdepasse2026".
 */
function isCommon(password: string) {
  commonPasswords ??= new Set(
    readFileSync(app.makePath('resources/common_passwords.txt'), 'utf8').trim().split('\n')
  )
  const plain = password.toLowerCase()
  return commonPasswords.has(plain) || commonPasswords.has(plain.replace(/[^\p{L}]+$/u, ''))
}

/**
 * The same accent has several codes, and each system types its own.
 */
const normalize = (password: string) => password.normalize('NFKC')

function containsName(password: string, login: string, owner: Owner) {
  const plain = withoutAccents(password)
  const names = [login, owner.firstName, owner.lastName, owner.usageName ?? ''].map(withoutAccents)
  return names.some((name) => name.length >= MIN_NAME_LENGTH && plain.includes(name))
}

export default class PasswordService {
  check(typed: string, login: string, owner: Owner): PasswordProblem | null {
    const password = normalize(typed)
    const length = [...password].length
    if (length < MIN_LENGTH) return 'too_short'
    if (length > MAX_LENGTH) return 'too_long'
    if (isCommon(password)) return 'too_common'
    return containsName(password, login, owner) ? 'contains_name' : null
  }

  hash(password: string): Promise<string> {
    return hash.make(normalize(password))
  }

  /**
   * Without any password to compare to, does the same work: the time of the
   * answer does not tell whether the account exists.
   */
  async verify(stored: string | null, password: string): Promise<boolean> {
    unusableHash ??= hash.make(newToken())
    const matches = await hash.verify(stored ?? (await unusableHash), normalize(password))
    return matches && stored !== null
  }
}
