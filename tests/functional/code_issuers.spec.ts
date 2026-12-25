import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import type Delegation from '#models/delegation'
import StaffRole from '#models/staff_role'
import Teaching from '#models/teaching'
import type { Action } from '#contracts/rights'
import ActivationService from '#services/activation_service'
import DelegationService from '#services/delegation_service'
import { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { onSchoolDay } from '#tests/helpers/school_day'
import { protectPerson } from '#tests/helpers/second_step'
import { signInAs } from '#tests/helpers/signed_in'

const YESTERDAY = '2026-09-30'
const PASSWORD = 'vent calme orange 31'
const LENT: Action[] = ['family_account.manage']

interface Sheet {
  login: string
  code: string
}

/**
 * The teacher borrows the accounts of the whole school from the management
 */
async function setup(client: ApiClient) {
  const school = await createFamilies()
  const teacher = await signInAs(client, school.martin.id)
  await protectPerson(school.martin.id)
  const manager = await signInStaff(client, 'management')
  const cpe = await signInStaff(client, 'school_life', [school.classB.levelId!])
  const lend = (borrowerId: string, actions = LENT) =>
    new DelegationService().lend({
      lenderId: manager.person.id,
      borrowerId,
      actions,
      from: '2026-10-01',
      until: '2026-10-15',
      source: null,
    })
  const takeBack = ({ id }: Delegation) =>
    new DelegationService().revoke(id, manager.person.id, null)
  return { ...school, teacher, manager, cpe, lend, takeBack }
}

async function print(browser: TestBrowser, ...people: { id: string }[]): Promise<Sheet[]> {
  const personIds = people.map(({ id }) => id)
  const response = await browser.send('POST', '/api/accounts/codes', { personIds })
  response.assertStatus(200)
  return response.body().data
}

/**
 * Tells whether a sheet still works, without using it
 */
async function works(client: ApiClient, { login, code }: Sheet) {
  const browser = new TestBrowser(client)
  const response = await browser.send('POST', '/api/auth/activation/check', { login, code })
  return response.status() === 200
}

test.group('Codes after the end of a right', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('stop when the loan behind them is taken back', async ({ client, assert }) => {
    const { teacher, manager, martin, remi, lea, lend, takeBack } = await setup(client)
    const loan = await lend(martin.id)
    const [lent] = await print(teacher, remi)
    const [own] = await print(manager.browser, lea)
    assert.isTrue(await works(client, lent))

    await takeBack(loan)
    assert.isFalse(await works(client, lent))
    assert.isTrue(await works(client, own))
    const refused = await new TestBrowser(client).send('POST', '/api/auth/activation', {
      ...lent,
      password: PASSWORD,
    })
    assert.equal(refused.body().error.code, 'E_WRONG_CODE')
  })

  test('last when a loan only comes to its end', async ({ client, assert }) => {
    const { teacher, martin, remi, lend } = await setup(client)
    const loan = await lend(martin.id)
    const [sheet] = await print(teacher, remi)
    await loan.merge({ startsOn: YESTERDAY, endsOn: YESTERDAY }).save()
    assert.isTrue(await works(client, sheet))
  })

  test('only stop with the loan that was needed', async ({ client, assert }) => {
    const { cpe, remi, paul, lend, takeBack } = await setup(client)
    const other = await lend(cpe.person.id, ['log.read'])
    const loan = await lend(cpe.person.id)
    const sheets = await print(cpe.browser, remi, paul)
    const ownSheet = sheets.find(({ login }) => login.startsWith('remi'))!
    const lentSheet = sheets.find(({ login }) => login.startsWith('paul'))!
    await takeBack(other)
    assert.isTrue(await works(client, lentSheet))
    await takeBack(loan)
    assert.isFalse(await works(client, lentSheet))
    assert.isTrue(await works(client, ownSheet))
  })

  test('stop with the role of the person who made them', async ({ client, assert }) => {
    const { cpe, remi } = await setup(client)
    const [sheet] = await print(cpe.browser, remi)
    const role = StaffRole.query().where('personId', cpe.person.id)
    await role.clone().update({ endsOn: '2026-10-01' })
    assert.isTrue(await works(client, sheet))
    await role.clone().update({ endsOn: YESTERDAY })
    assert.isFalse(await works(client, sheet))
  })

  test('stop with the role of the lender, or the work of the borrower', async ({
    client,
    assert,
  }) => {
    const { teacher, manager, martin, remi, lend } = await setup(client)
    await lend(martin.id)
    const [sheet] = await print(teacher, remi)
    const role = StaffRole.query().where('personId', manager.person.id)
    await role.clone().update({ endsOn: YESTERDAY })
    assert.isFalse(await works(client, sheet))
    await role.clone().update({ endsOn: null })
    assert.isTrue(await works(client, sheet))
    await Teaching.query().where('teacherId', martin.id).update({ endsOn: YESTERDAY })
    assert.isFalse(await works(client, sheet))
  })

  test('stop when an account behind them is disabled', async ({ client, assert }) => {
    const { cpe, teacher, manager, martin, remi, pupilOfMartin, lend } = await setup(client)
    await lend(martin.id)
    const [own] = await print(cpe.browser, remi)
    const [lent] = await print(teacher, pupilOfMartin)
    for (const [{ id }, sheet] of [
      [cpe.person, own],
      [manager.person, lent],
    ] as const) {
      assert.isTrue(await works(client, sheet))
      await Account.query().where('personId', id).update({ status: 'disabled' })
      assert.isFalse(await works(client, sheet))
    }
  })

  test('never stop when the server made them', async ({ client, assert }) => {
    const { cpe, remi } = await setup(client)
    await print(cpe.browser, remi)
    const account = await Account.findByOrFail('personId', remi.id)
    const [sheet] = await new ActivationService().issue([account.id])
    await StaffRole.query().where('personId', cpe.person.id).update({ endsOn: YESTERDAY })
    assert.isTrue(await works(client, sheet))
  })
})
