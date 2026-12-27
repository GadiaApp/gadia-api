import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import Account from '#models/account'
import Session from '#models/session'
import StaffRole, { type StaffRoleName } from '#models/staff_role'
import AccountService from '#services/account_service'
import PasswordService from '#services/password_service'
import { PASSWORD } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { createPerson } from '#tests/helpers/people'
import { protect } from '#tests/helpers/second_step'

/**
 * Signs a person in, with a second step when their role needs one. It can be done
 * again, once the time has changed.
 */
export async function signInAs(client: ApiClient, personId: string) {
  const [created] = (await Account.findBy('personId', personId))
    ? []
    : await new AccountService().create([personId])
  const account = created ?? (await Account.findByOrFail('personId', personId))
  const passwordHash = await new PasswordService().hash(PASSWORD)
  await Account.query().where('id', account.id).update({ status: 'active', passwordHash })
  const browser = new TestBrowser(client)
  const credentials = { login: account.login, password: PASSWORD }
  const response = await browser.send('POST', '/api/auth/login', credentials)
  if (response.body().data.step === 'setup') await protect(account)
  return browser
}

export async function createStaff(role: StaffRoleName, levelIds: string[] = []) {
  const person = await createPerson('Staff', role.replace('_', ''))
  const held = await StaffRole.create({ personId: person.id, role, startsOn: '2020-01-01' })
  await held.related('levels').attach(levelIds)
  return person
}

/**
 * Signs the same person in again, in the same browser: a session does not last
 * until another day.
 */
export async function renewSession(client: ApiClient, browser: TestBrowser, personId: string) {
  const { cookies } = await signInAs(client, personId)
  const { id: accountId } = await Account.findByOrFail('personId', personId)
  const now = DateTime.now().toJSDate()
  await Session.query().where({ accountId }).update({ verifiedAt: now, provedAt: now })
  for (const [name, value] of cookies) browser.cookies.set(name, value)
}
