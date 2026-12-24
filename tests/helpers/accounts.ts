import hash from '@adonisjs/core/services/hash'
import type { TestContext } from '@japa/runner/core'
import type { Exception } from '@adonisjs/core/exceptions'
import AccountService from '#services/account_service'
import ActivationService from '#services/activation_service'
import PasswordService from '#services/password_service'
import { createPerson } from '#tests/helpers/people'

export const PASSWORD = 'kj4 zqv8 wxm'
export const BROWSER = {
  device: null,
  address: '203.0.113.77',
  userAgent: 'Firefox',
  isShared: false,
}

export async function createPending(firstName = 'Paul') {
  const { id } = await createPerson(firstName, 'Martin')
  const [account] = await new AccountService().create([id])
  const [{ code }] = await new ActivationService().issue([account.id])
  return { account, code }
}

export async function createActive(firstName = 'Paul') {
  const { account } = await createPending(firstName)
  const passwordHash = await new PasswordService().hash(PASSWORD)
  return account.merge({ status: 'active', passwordHash }).save()
}

/**
 * Returns the code of the error, or "done"
 */
export async function outcome(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'done'
  } catch (error) {
    return (error as Exception).code ?? String(error)
  }
}

/**
 * Counts the passwords compared until the end of the test
 */
export function countComparisons(cleanup: TestContext['cleanup']) {
  const original = hash.verify
  const counter = { total: 0 }
  hash.verify = function (stored, plain) {
    counter.total++
    return original.call(this, stored, plain)
  }
  cleanup(() => {
    hash.verify = original
  })
  return counter
}
