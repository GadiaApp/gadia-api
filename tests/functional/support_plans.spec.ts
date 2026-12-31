import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import StaffRole from '#models/staff_role'
import SupportPlan from '#models/support_plan'
import type { TestBrowser } from '#tests/helpers/browser'
import { openRecords } from '#tests/helpers/pupil_records'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const URL = '/api/support-plans'
const PLAN = {
  ...{ type: 'pai', startsOn: '2026-09-01', endsOn: '2027-07-05', agreedOn: '2026-09-10' },
  adjustments: ['Tiers temps', 'Place au premier rang'],
}

const adjustmentsSeenBy = (browser: TestBrowser) =>
  pick(dataOf(browser, 'GET', '/api/adjustments'), ({ pupils }) => pupils)

test.group('Support plans', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('tell a teacher what to adapt, and not in which frame', async ({ client, assert }) => {
    const { schoolLife, teacher, nina, classmateOfPaul } = await openRecords(client)
    for (const { id } of [nina, classmateOfPaul])
      assert.isNull(await codeOf(schoolLife, 'POST', URL, { ...PLAN, pupilId: id }))
    const pupils = await adjustmentsSeenBy(teacher)
    assert.lengthOf(pupils, 1)
    assert.equal(pupils[0].pupil.firstName, 'Nina')
    assert.deepEqual(pupils[0].adjustments, PLAN.adjustments)
    assert.notInclude(JSON.stringify(pupils), 'pai')
    assert.equal(await codeOf(teacher, 'GET', URL), 'E_RIGHT_MISSING')
  })

  test('are shown once the family has agreed, and while they last', async ({ client, assert }) => {
    const { schoolLife, teacher, mother, aunt, pupil, nina, seenBy } = await openRecords(client)
    await codeOf(schoolLife, 'POST', URL, { ...PLAN, agreedOn: null, pupilId: nina.id })
    assert.isEmpty(await adjustmentsSeenBy(teacher))
    assert.isEmpty(await pick(seenBy(mother), ({ plans }) => plans))
    const { id } = await SupportPlan.firstOrFail()
    const change = (values: object, version: number) =>
      codeOf(schoolLife, 'PUT', `${URL}/${id}`, { ...PLAN, ...values, version })
    assert.isNull(await change({}, 1))
    assert.equal(await change({}, 1), 'E_CHANGED_MEANWHILE')
    assert.lengthOf(await adjustmentsSeenBy(teacher), 1)
    for (const browser of [mother, pupil])
      assert.lengthOf(await pick(seenBy(browser), ({ plans }) => plans), 1)
    assert.isEmpty(await pick(seenBy(aunt), ({ plans }) => plans))
    assert.isNull(await change({ endsOn: '2026-10-04' }, 2))
    assert.isEmpty(await adjustmentsSeenBy(teacher))
    assert.isNull(await codeOf(schoolLife, 'POST', `${URL}/${id}/remove`, { version: 3 }))
    assert.isNull(await SupportPlan.first())
  })

  test('of a child are written by a colleague', async ({ client, assert }) => {
    const { martin, lea, nina, schoolLife } = await openRecords(client)
    await codeOf(schoolLife, 'POST', URL, { ...PLAN, pupilId: lea.id })
    const { id } = await SupportPlan.firstOrFail()
    await StaffRole.create({ personId: martin.id, role: 'school_life', startsOn: '2026-09-01' })
    const browser = await signInAs(client, martin.id)
    const refusals = [
      await codeOf(browser, 'POST', URL, { ...PLAN, pupilId: lea.id }),
      await codeOf(browser, 'PUT', `${URL}/${id}`, { ...PLAN, version: 1 }),
      await codeOf(browser, 'POST', `${URL}/${id}/remove`, { version: 1 }),
    ]
    assert.deepEqual(refusals, ['E_OWN_FAMILY', 'E_OWN_FAMILY', 'E_OWN_FAMILY'])
    assert.isEmpty(await pick(dataOf(browser, 'GET', URL), ({ plans }) => plans))
    assert.isNull(await codeOf(browser, 'POST', URL, { ...PLAN, pupilId: nina.id }))
  })
})
