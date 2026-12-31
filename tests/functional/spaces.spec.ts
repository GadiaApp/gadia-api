import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import testUtils from '@adonisjs/core/services/test_utils'
import { type Entry, GADIA, SPACES } from '#contracts/sign_in'
import type { Role } from '#contracts/session'
import Session from '#models/session'
import StaffRole from '#models/staff_role'
import DelegationService from '#services/delegation_service'
import GuardianshipService from '#services/guardianship_service'
import RightsService from '#services/rights_service'
import { outcome } from '#tests/helpers/accounts'
import type { TestBrowser } from '#tests/helpers/browser'
import { createTeaching } from '#tests/helpers/courses'
import { lendRights } from '#tests/helpers/loans'
import { createPerson } from '#tests/helpers/people'
import { createReferenceSchool } from '#tests/helpers/school'
import { onSchoolDay } from '#tests/helpers/school_day'
import { protectPerson } from '#tests/helpers/second_step'
import { createStaff, signInAs } from '#tests/helpers/signed_in'
import { createProvider, openSpace, signInFrom } from '#tests/helpers/spaces'

const DAY = '2026-10-01'
const START = '2026-09-01'
const load = (personId: string, entry: Entry) => new RightsService().load(personId, DAY, entry)

async function describe(browser: TestBrowser) {
  const response = await browser.send('GET', '/api/auth/session')
  return response.body().data
}

const stepOf = async (browser: TestBrowser) => {
  const { step } = await describe(browser)
  return step
}

async function codeOf(browser: TestBrowser, url: string) {
  const response = await browser.send('GET', url)
  return response.body().error?.code ?? 'done'
}

/**
 * Creates somebody who only has this role
 */
async function createHolder(role: Role) {
  if (role !== 'pupil' && role !== 'guardian' && role !== 'teacher') return createStaff(role)
  const { paul, classB } = await createReferenceSchool()
  if (role === 'pupil') return paul
  const person = await createPerson('Zoé', 'Garnier')
  if (role === 'teacher') {
    const subject = 'Anglais'
    await createTeaching({ groupId: classB.id, subject, teacherId: person.id, startsOn: START })
  } else {
    const link = { pupilId: paul.id, guardianId: person.id, access: 'full' as const, from: START }
    await new GuardianshipService().setAccess(link)
  }
  return person
}

/**
 * Mrs Martin teaches and has children. The school leaves the teachers to the
 * provider, and the parents to their Gadia account.
 */
async function splitSpaces(client: ApiClient) {
  const school = await createReferenceSchool()
  const provider = await createProvider()
  const outside = await signInFrom(client, school.martin.id, provider.id)
  const direct = await signInAs(client, school.martin.id)
  await openSpace('teacher', false, [provider.id])
  return { ...school, provider, direct, outside }
}

test.group('Spaces of a session', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('{$self} opens only in the ways that the school chose')
    .with([...SPACES])
    .run(async ({ client, assert }, role) => {
      const person = await createHolder(role)
      const { id: providerId } = await createProvider()
      const outside = await signInFrom(client, person.id, providerId)
      const direct = await signInAs(client, person.id)
      await Session.query().update({ verifiedAt: DateTime.now().toJSDate() })

      for (const [isGadiaAllowed, isOutsideAllowed] of [
        [true, true],
        [true, false],
        [false, true],
        [false, false],
      ]) {
        await openSpace(role, isGadiaAllowed, isOutsideAllowed ? [providerId] : [])
        const cases = [
          { browser: direct, isOpen: isGadiaAllowed || role === 'admin' },
          { browser: outside, isOpen: isOutsideAllowed },
        ]
        for (const { browser, isOpen } of cases) {
          const session = await describe(browser)
          const code = await codeOf(browser, '/api/schedules/mine')
          if (isOpen) {
            assert.deepEqual(session.roles, [role])
            assert.isNotEmpty(session.actions)
            assert.equal(code, 'done')
          } else {
            assert.equal(session.step, 'closed')
            assert.deepEqual(Object.keys(session).toSorted(), ['elsewhere', 'openedAt', 'step'])
            assert.equal(session.elsewhere[0].role, role)
            assert.equal(code, 'E_SPACE_CLOSED')
          }
        }
      }
    })

  test('show a teacher and parent one space for each way in', async ({ client, assert }) => {
    const { provider, direct, outside, paul } = await splitSpaces(client)
    const [there, here] = [await describe(outside), await describe(direct)]
    assert.deepEqual(there.roles, ['teacher'])
    assert.deepEqual(there.elsewhere, [
      { role: 'guardian', isGadiaAllowed: true, providers: [], message: null },
    ])
    assert.deepEqual(here.roles, ['guardian'])
    const { id, name } = provider
    assert.deepEqual(here.elsewhere[0].providers, [{ id, name }])
    assert.equal(await codeOf(outside, `/api/pupils/${paul.id}`), 'E_PUPIL_NOT_FOUND')
    assert.equal(await codeOf(direct, `/api/pupils/${paul.id}`), 'done')
  })

  test('keep a lent right while the borrower has an open place at work', async ({
    client,
    assert,
  }) => {
    const { martin, provider } = await splitSpaces(client)
    const lender = await createStaff('school_life')
    await signInAs(client, lender.id)
    await lendRights(lender.id, martin.id, 'pupil.record')
    await openSpace('school_life', false)
    const outside = await load(martin.id, { kind: 'provider', providerId: provider.id })
    const direct = await load(martin.id, GADIA)
    assert.isTrue(outside.of('pupil.record').some(({ lentBy }) => lentBy === lender.id))
    assert.isFalse(direct.of('pupil.record').some(({ lentBy }) => lentBy === lender.id))
  })

  test('hide the loans of a closed place at work', async ({ client, assert }) => {
    const { martin, direct, outside } = await splitSpaces(client)
    const lender = await createStaff('school_life')
    await lendRights(lender.id, martin.id, 'pupil.record')
    const readLoans = async (browser: TestBrowser) => {
      const response = await browser.send('GET', '/api/delegations')
      return response.body().data.received
    }
    assert.isEmpty(await readLoans(direct))
    assert.lengthOf(await readLoans(outside), 1)
  })

  test('do not let a right be lent from a closed one', async ({ assert }) => {
    const { martin } = await createReferenceSchool()
    const { id: providerId } = await createProvider()
    const lender = await createStaff('school_life')
    const entry = { kind: 'provider' as const, providerId }
    const loan = { lenderId: lender.id, borrowerId: martin.id, from: DAY, until: DAY, source: null }
    const lend = () => new DelegationService().lend({ ...loan, entry, actions: ['pupil.record'] })
    assert.equal(await outcome(lend()), 'E_RIGHT_NOT_OWNED')
    await openSpace('school_life', true, [providerId])
    assert.equal(await outcome(lend()), 'done')
  })

  test('keep the care that a closed role needs', async ({ client, assert }) => {
    const { martin, provider, outside } = await splitSpaces(client)
    await StaffRole.create({ personId: martin.id, role: 'management', startsOn: START })
    const session = await describe(outside)
    assert.deepEqual(session, { step: 'setup', firstName: 'Claire', openedAt: session.openedAt })
    const rights = await load(martin.id, { kind: 'provider', providerId: provider.id })
    assert.deepEqual(rights.roles, ['teacher'])
    assert.include(rights.strictestRoles, 'management')
  })

  test('say nothing of a closed one before the code', async ({ client, assert }) => {
    const person = await createStaff('management')
    const browser = await signInAs(client, person.id)
    await openSpace('management', false)
    assert.equal(await stepOf(browser), 'closed')
    const waiting = await signInAs(client, person.id)
    const pending = await describe(waiting)
    assert.deepEqual(pending, { step: 'code', openedAt: pending.openedAt })
    await waiting.send('POST', '/api/auth/mfa/code', { code: '000000' })
    const pendingAgain = await describe(waiting)
    assert.deepEqual(pendingAgain, { step: 'code', openedAt: pendingAgain.openedAt })
  })

  test('are not called closed for somebody without any role', async ({ client, assert }) => {
    const { id } = await createPerson()
    const browser = await signInAs(client, id)
    for (const role of SPACES) await openSpace(role, false)
    assert.equal(await stepOf(browser), 'done')
  })

  test('do not hide the second step that an account already has', async ({ client, assert }) => {
    const { martin, outside } = await splitSpaces(client)
    await protectPerson(martin.id)
    assert.equal(await stepOf(outside), 'done')
  })
})
