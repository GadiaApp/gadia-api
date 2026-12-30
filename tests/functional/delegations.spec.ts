import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import { GADIA } from '#contracts/sign_in'
import type { Action } from '#contracts/rights'
import { sessionLimits } from '#contracts/session'
import Account from '#models/account'
import Delegation from '#models/delegation'
import Person from '#models/person'
import StaffRole, { type StaffRoleName } from '#models/staff_role'
import Teaching from '#models/teaching'
import AccountService from '#services/account_service'
import DelegationService from '#services/delegation_service'
import RightsService from '#services/rights_service'
import { outcome } from '#tests/helpers/accounts'
import { createPerson } from '#tests/helpers/people'
import { createTeaching } from '#tests/helpers/courses'
import { createReferenceSchool } from '#tests/helpers/school'

const delegations = new DelegationService()
type Loan = Omit<Parameters<DelegationService['lend']>[0], 'source'>
const service = {
  lend: (loan: Loan) => delegations.lend({ ...loan, source: null }),
  revoke: (id: string, lenderId: string) => delegations.revoke(id, lenderId, null),
}
const rights = new RightsService()
const FROM = '2026-10-01'
const UNTIL = '2026-10-15'
const DAY = '2026-10-10'

async function activate(...people: Person[]) {
  await new AccountService().create(people.map(({ id }) => id))
  await Account.query().update({ status: 'active', passwordHash: 'unused' })
}

async function giveRole(firstName: string, role: StaffRoleName) {
  const person = await createPerson(firstName)
  await StaffRole.create({ personId: person.id, role, startsOn: '2026-09-01' })
  return person
}

/**
 * Mrs Martin, and a colleague who teaches in 1re A
 */
async function setup() {
  const school = await createReferenceSchool()
  const colleague = await createPerson('Hugo', 'Collègue')
  const link = { teacherId: colleague.id, groupId: school.classOfPaul.id, subject: 'Anglais' }
  await createTeaching({ ...link, startsOn: '2026-09-01' })
  await activate(school.martin, colleague)
  const lend = (actions: Action[] = ['pupil.identity'], borrowerId = colleague.id) =>
    service.lend({
      lenderId: school.martin.id,
      borrowerId,
      actions,
      from: FROM,
      until: UNTIL,
    })
  return { ...school, colleague, lend }
}

async function visible(personId: string, day = DAY, action: Action = 'pupil.identity') {
  const loaded = await rights.load(personId, day, GADIA)
  const people = await Person.query().where(loaded.pupils(action)).orderBy('firstName')
  return people.map(({ firstName }) => firstName)
}

test.group('Delegations', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('lend the rights of the work between two days', async ({ assert }) => {
    const { lend, colleague, lea, paul, martin, classB } = await setup()
    await lend()
    assert.deepEqual(await visible(colleague.id, '2026-09-30'), ['Oscar', 'Paul'])
    assert.deepEqual(await visible(colleague.id, FROM), ['Léa', 'Nina', 'Oscar', 'Paul'])
    assert.deepEqual(await visible(colleague.id, UNTIL), ['Léa', 'Nina', 'Oscar', 'Paul'])
    assert.deepEqual(await visible(colleague.id, '2026-10-16'), ['Oscar', 'Paul'])
    assert.isEmpty(await visible(colleague.id, DAY, 'pupil.record'))

    const loaded = await rights.load(colleague.id, DAY, GADIA)
    const forLea = await loaded.explain('pupil.identity', lea.id)
    assert.equal(forLea?.lentBy, martin.id)
    const forPaul = await loaded.explain('pupil.identity', paul.id)
    assert.isNull(forPaul?.lentBy)
    const forClass = await loaded.explainGroup('pupil.identity', classB.id)
    assert.equal(forClass?.lentBy, martin.id)
  })

  test('never lend the rights of a mother', async ({ assert }) => {
    const { lend, colleague } = await setup()
    assert.equal(await outcome(lend(['pupil.record'])), 'E_RIGHT_NOT_OWNED')
    await Teaching.query().where('teacherId', colleague.id).delete()
    const { id } = await giveRole('Anne', 'admin')
    await lend(['pupil.identity'], id)
    await StaffRole.query().delete()
    assert.isEmpty(await visible(id))
    const other = await giveRole('Zoe', 'admin')
    const { id: loanId } = await Delegation.firstOrFail()
    await db.table('delegation_actions').insert({ delegation_id: loanId, action: 'pupil.record' })
    await Delegation.query().update({ borrowerId: other.id })
    assert.isEmpty(await visible(other.id, DAY, 'pupil.record'))
  })

  test('stop with the links or the account of the lender', async ({ assert }) => {
    const { lend, colleague, martin } = await setup()
    await lend()
    assert.include(await visible(colleague.id), 'Léa')
    const account = await Account.findByOrFail('personId', martin.id)
    await account.merge({ status: 'disabled' }).save()
    assert.notInclude(await visible(colleague.id), 'Léa')
    await account.merge({ status: 'active' }).save()
    await Teaching.query().where('teacherId', martin.id).update({ endsOn: '2026-10-09' })
    assert.notInclude(await visible(colleague.id), 'Léa')
    assert.include(await visible(colleague.id, '2026-10-09'), 'Léa')
  })

  test('stop with the work of the borrower', async ({ assert }) => {
    const { lend, colleague } = await setup()
    await lend()
    await Teaching.query().where('teacherId', colleague.id).update({ endsOn: '2026-10-09' })
    assert.isEmpty(await visible(colleague.id))
  })

  test('can be taken back at once, by the lender only', async ({ assert }) => {
    const { lend, colleague, martin } = await setup()
    const { id } = await lend()
    for (const [wrongId, lenderId] of [
      [id, colleague.id],
      [randomUUID(), martin.id],
    ]) {
      const attempt = service.revoke(wrongId, lenderId)
      assert.equal(await outcome(attempt), 'E_DELEGATION_NOT_FOUND')
    }
    await service.revoke(id, martin.id)
    assert.notInclude(await visible(colleague.id), 'Léa')
    assert.equal(await outcome(service.revoke(id, martin.id)), 'E_DELEGATION_NOT_FOUND')
  })

  test('can cross each other', async ({ assert }) => {
    const { martin, colleague } = await setup()
    const lend = (lenderId: string, borrowerId: string) =>
      outcome(
        service.lend({
          lenderId,
          borrowerId,
          actions: ['pupil.identity'],
          from: FROM,
          until: UNTIL,
        })
      )
    for (let round = 0; round < 10; round++) {
      await Delegation.query().update({ revokedAt: new Date() })
      const both = await Promise.all([lend(martin.id, colleague.id), lend(colleague.id, martin.id)])
      assert.deepEqual(both, ['done', 'done'])
    }
  })

  test('exist once for the same right, person and days', async ({ assert }) => {
    const { martin, colleague } = await setup()
    const manager = await giveRole('Anne', 'management')
    const loan = { lenderId: manager.id, borrowerId: colleague.id, from: FROM, until: UNTIL }
    const lend = (actions: Action[], change = {}) =>
      outcome(service.lend({ ...loan, actions, ...change }))
    const both = await Promise.all([lend(['pupil.record']), lend(['pupil.record'])])
    assert.sameMembers(both, ['done', 'E_LOAN_EXISTS'])
    assert.equal(await lend(['pupil.record', 'log.read'], { from: UNTIL }), 'E_LOAN_EXISTS')
    assert.equal(await lend(['log.read']), 'done')
    assert.equal(await lend(['pupil.record'], { borrowerId: martin.id }), 'done')
    const next = { from: '2026-10-16', until: '2026-10-20' }
    assert.equal(await lend(['pupil.record'], next), 'done')

    const { id } = await Delegation.query().where('startsOn', '2026-10-16').firstOrFail()
    await service.revoke(id, manager.id)
    assert.equal(await lend(['pupil.record'], next), 'done')
  })

  test('do not pass from one borrower to the next', async ({ assert }) => {
    const { colleague, martin } = await setup()
    const manager = await giveRole('Anne', 'management')
    await activate(manager)
    const base = { from: FROM, until: UNTIL }
    const actions: Action[] = ['pupil.record']
    await service.lend({ lenderId: manager.id, borrowerId: colleague.id, actions, ...base })
    const again = { lenderId: colleague.id, borrowerId: martin.id, actions, ...base }
    assert.equal(await outcome(service.lend(again)), 'E_RIGHT_NOT_OWNED')

    const { id } = await service.lend({ ...again, actions: ['pupil.identity'] })
    await db
      .from('delegation_actions')
      .where('delegation_id', id)
      .update({ action: 'pupil.record' })
    assert.deepEqual(await visible(martin.id, DAY, 'pupil.record'), ['Léa', 'Paul'])
  })

  test('refuse what cannot be lent, and to whom', async ({ assert }) => {
    const { colleague, paul } = await setup()
    const admin = await giveRole('Anne', 'admin')
    const lend = (actions: Action[], borrowerId = colleague.id, until = UNTIL) =>
      outcome(service.lend({ lenderId: admin.id, borrowerId, actions, from: FROM, until }))
    assert.equal(await lend(['staff.manage']), 'E_RIGHT_NOT_LENDABLE')
    assert.equal(await lend(['pupil.identity', 'rights.adjust']), 'E_RIGHT_NOT_LENDABLE')
    assert.equal(await lend([]), 'E_RIGHT_NOT_LENDABLE')
    assert.equal(await lend(['person.update']), 'E_RIGHT_NOT_OWNED')
    assert.equal(await lend(['pupil.identity'], paul.id), 'E_BORROWER_REFUSED')
    assert.equal(await lend(['pupil.identity'], admin.id), 'E_BORROWER_REFUSED')
    assert.equal(await lend(['pupil.identity'], colleague.id, '2026-09-30'), 'E_LINK_DATES')
    assert.isEmpty(await Delegation.all())

    const { id } = await service.lend({
      lenderId: admin.id,
      borrowerId: colleague.id,
      actions: ['log.read'],
      from: FROM,
      until: UNTIL,
    })
    await activate(admin)
    await db
      .from('delegation_actions')
      .where('delegation_id', id)
      .update({ action: 'staff.manage' })
    const loaded = await rights.load(colleague.id, DAY, GADIA)
    assert.isFalse(loaded.can('staff.manage'))
  })

  test('shorten the session of the borrower', async ({ assert }) => {
    const { colleague } = await setup()
    const manager = await giveRole('Anne', 'management')
    await activate(manager)
    await service.lend({
      lenderId: manager.id,
      borrowerId: colleague.id,
      actions: ['pupil.record'],
      from: FROM,
      until: UNTIL,
    })
    const hoursOn = async (day: string) => {
      const { strictestRoles, roles } = await rights.load(colleague.id, day, GADIA)
      assert.deepEqual(roles, ['teacher'])
      return sessionLimits(strictestRoles, false).idle.as('hours')
    }
    assert.equal(await hoursOn(DAY), 12)
    assert.equal(await hoursOn('2026-10-16'), 168)
  })
})
