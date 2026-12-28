import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import type { ApiClient } from '@japa/api-client'
import Absence from '#models/absence'
import AbsenceReason from '#models/absence_reason'
import DataAccess from '#models/data_access'
import StaffRole from '#models/staff_role'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { entry, finish, openRollCall, sending, separateLevels } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const REASON = { isValid: true, isCounted: false, isHealth: false, isShownToFamily: true }

/** The migrations give a first list, which only the first test would find */
async function forgetFirstReasons() {
  await AbsenceReason.query().delete()
}

/** Léa and Nina are away from maths */
async function openAbsences(client: ApiClient) {
  const day = await openRollCall(client)
  const list = [entry(day.lea.id, 'absent'), entry(day.pupilOfMartin.id, 'absent')]
  await finish(day.school.browser, day.maths.id, sending(list))
  const strike = await AbsenceReason.create({ name: 'Transports', ...REASON, position: 0 })
  const absenceOf = (pupilId: string) => Absence.findByOrFail('pupilId', pupilId)
  const lea = await absenceOf(day.lea.id)
  const nina = await absenceOf(day.pupilOfMartin.id)
  const decide = (rows: Absence[], values: object, browser = day.school.browser) =>
    codeOf(browser, 'POST', '/api/absences/decisions', {
      absences: rows.map(({ id, version }) => ({ id, version })),
      ...values,
    })
  return { ...day, strike, absences: { lea, nina }, decide }
}

test.group('Absences | decisions', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  group.each.setup(forgetFirstReasons)
  onSchoolDay(group)

  test('give one reason to several pupils, and keep their texts', async ({ client, assert }) => {
    const { absences, decide, strike, school } = await openAbsences(client)
    const { lea, nina } = absences
    assert.isNull(await decide([lea], { comment: 'Sa mère a appelé' }))
    await lea.refresh()
    const accepted = { reasonId: strike.id, familyState: 'justified', schoolState: 'accepted' }
    assert.isNull(await decide([lea, nina], accepted))
    for (const row of [await lea.refresh(), await nina.refresh()]) {
      assert.deepInclude(row.serialize(), accepted)
      assert.equal(row.handledBy, school.person.id)
      assert.isNotNull(row.handledAt)
    }
    assert.deepEqual([lea.comment, nina.comment], ['Sa mère a appelé', null])
    const lines = await DataAccess.query().where({ action: 'attendance.handle', isChange: true })
    assert.sameMembers(
      lines.map(({ targetId }) => targetId),
      [lea.pupilId, lea.pupilId, nina.pupilId]
    )
  })

  test('change nothing when one absence is no longer the one that was read', async ({
    client,
    assert,
  }) => {
    const { absences, decide, strike } = await openAbsences(client)
    const { lea, nina } = absences
    const [before] = await Absence.query().where('id', nina.id)
    assert.isNull(await decide([nina], { comment: 'Vue' }))
    const reason = { reasonId: strike.id }
    assert.equal(await decide([lea, before], reason), 'E_ABSENCE_CHANGED')
    await lea.refresh()
    assert.isNull(lea.reasonId)
    await nina.refresh()
    await nina.merge({ voidedAt: nina.createdAt }).save()
    assert.equal(await decide([nina], reason), 'E_ABSENCE_CHANGED')
  })

  test('need a reason to accept, and one that the school still uses', async ({
    client,
    assert,
  }) => {
    const { absences, decide, strike } = await openAbsences(client)
    const { lea } = absences
    assert.equal(await decide([lea], { schoolState: 'accepted' }), 'E_ABSENCE_REASON_MISSING')
    assert.equal(await decide([lea], { reasonId: randomUUID() }), 'E_ABSENCE_REASON_REFUSED')
    assert.isNull(await decide([lea], { reasonId: strike.id }))
    await lea.refresh()
    await strike.merge({ withdrawnAt: strike.createdAt }).save()
    assert.isNull(await decide([lea], { reasonId: strike.id, schoolState: 'accepted' }))
    const nina = [absences.nina]
    assert.equal(await decide(nina, { reasonId: strike.id }), 'E_ABSENCE_REASON_REFUSED')
    assert.equal(await decide(nina, {}), 'VALIDATION_ERROR')
  })

  test('answer the doubt of an absence that has changed', async ({ client, assert }) => {
    const { absences, decide, strike } = await openAbsences(client)
    await absences.lea.merge({ isToReview: true }).save()
    assert.isNull(await decide([absences.lea], { reasonId: strike.id }))
    await absences.lea.refresh()
    assert.isFalse(absences.lea.isToReview)
  })

  test('belong to the school life and the management, for their own levels', async ({
    client,
    assert,
  }) => {
    const day = await openAbsences(client)
    const { absences, decide, teacher } = day
    const values = { familyState: 'asked' }
    const lea = [absences.lea]
    assert.equal(await decide(lea, values, teacher), 'E_RIGHT_MISSING')
    for (const role of ['supervisor', 'admin'] as const) {
      const { browser } = await signInStaff(client, role)
      assert.equal(await decide(lea, values, browser), 'E_RIGHT_MISSING')
    }
    assert.isNull(await decide([absences.nina], values, day.browser))

    const { first, second } = await separateLevels(day)
    const role = await StaffRole.query().where('personId', day.school.person.id).firstOrFail()
    await role.related('levels').attach([first.id])
    assert.equal(await decide(lea, values), 'E_ABSENCE_NOT_FOUND')
    await role.related('levels').sync([second.id])
    assert.isNull(await decide(lea, values))
  })

  test('are never about the own family', async ({ client, assert }) => {
    const { absences, decide, martin } = await openAbsences(client)
    await StaffRole.create({ personId: martin.id, role: 'school_life', startsOn: '2026-09-01' })
    const browser = await signInAs(client, martin.id)
    const values = { familyState: 'justified' }
    assert.equal(await decide([absences.nina, absences.lea], values, browser), 'E_OWN_FAMILY')
    await absences.nina.refresh()
    assert.equal(absences.nina.familyState, 'none')
    assert.isNull(await decide([absences.nina], values, browser))
  })
})

test.group('Absences | reasons', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  group.each.setup(forgetFirstReasons)
  onSchoolDay(group)

  test('are chosen by the management, and read by the school life', async ({ client, assert }) => {
    const manager = await signInStaff(client, 'management')
    const cpe = await signInStaff(client, 'school_life')
    const url = '/api/absence-reasons'
    const { id } = await dataOf(manager.browser, 'POST', url, { name: 'Stage', ...REASON })
    await dataOf(manager.browser, 'POST', url, { name: 'Maladie', ...REASON, isHealth: true })
    const same = { name: 'stage', ...REASON }
    assert.equal(await codeOf(manager.browser, 'POST', url, same), 'E_NAME_TAKEN')
    assert.isNull(await codeOf(manager.browser, 'PATCH', `${url}/${id}`, { isCounted: true }))
    const { reasons } = await dataOf(cpe.browser, 'GET', url)
    assert.deepEqual(
      reasons.map((one: any) => [one.name, one.isCounted, one.isHealth, one.isWithdrawn]),
      [
        ['Stage', true, false, false],
        ['Maladie', false, true, false],
      ]
    )
    assert.equal(await codeOf(cpe.browser, 'POST', url, same), 'E_RIGHT_MISSING')
    const teacher = await signInStaff(client, 'supervisor')
    assert.equal(await codeOf(teacher.browser, 'GET', url), 'E_RIGHT_MISSING')
  })

  test('are deleted when nobody used them, and else withdrawn', async ({ client, assert }) => {
    const { absences, decide, strike, browser } = await openAbsences(client)
    const url = `/api/absence-reasons/${strike.id}`
    assert.isNull(await decide([absences.lea], { reasonId: strike.id }))
    assert.isNull(await codeOf(browser, 'DELETE', url))
    await strike.refresh()
    assert.isNotNull(strike.withdrawnAt)
    assert.isNull(await codeOf(browser, 'PATCH', url, { isWithdrawn: false }))
    await strike.refresh()
    assert.isNull(strike.withdrawnAt)
    assert.isNull(await decide([await absences.lea.refresh()], { reasonId: null }))
    assert.isNull(await codeOf(browser, 'DELETE', url))
    assert.isNull(await AbsenceReason.find(strike.id))
  })
})
