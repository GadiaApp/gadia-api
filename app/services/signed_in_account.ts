import type { Role } from '#contracts/session'
import type Account from '#models/account'
import Person from '#models/person'

export interface SignedInAccount {
  login: string
  firstName: string
  lastName: string
  roles: Role[]
}

/**
 * What the pages show about the person who is signed in
 */
export async function describeAccount(account: Account, roles: Role[]): Promise<SignedInAccount> {
  const { firstName, lastName, usageName } = await Person.findOrFail(account.personId)
  return { login: account.login, firstName, lastName: usageName || lastName, roles }
}
