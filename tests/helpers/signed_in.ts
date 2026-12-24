import type { ApiClient } from '@japa/api-client'
import Account from '#models/account'
import StaffRole, { type StaffRoleName } from '#models/staff_role'
import AccountService from '#services/account_service'
import PasswordService from '#services/password_service'
import { PASSWORD } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { createPerson } from '#tests/helpers/people'

export async function signInAs(client: ApiClient, personId: string) {
  const [account] = await new AccountService().create([personId])
  const passwordHash = await new PasswordService().hash(PASSWORD)
  await Account.query().where('id', account.id).update({ status: 'active', passwordHash })
  const browser = new TestBrowser(client)
  await browser.send('POST', '/api/auth/login', { login: account.login, password: PASSWORD })
  return browser
}

export async function createStaff(role: StaffRoleName, levelIds: string[] = []) {
  const person = await createPerson('Staff', role.replace('_', ''))
  const held = await StaffRole.create({ personId: person.id, role, startsOn: '2020-01-01' })
  await held.related('levels').attach(levelIds)
  return person
}
