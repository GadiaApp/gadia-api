import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import testUtils from '@adonisjs/core/services/test_utils'
import Delegation from '#models/delegation'
import Enrolment from '#models/enrolment'
import RollCall from '#models/roll_call'
import { signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf } from '#tests/helpers/requests'
import {
  at,
  entry,
  finish,
  openRollCall,
  refusalOf,
  sending,
  separateLevels,
  type RollCallDay,
} from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'

const TUESDAY = '2026-10-06'
const NEXT_MONDAY = '2026-10-12'
const NEXT_TUESDAY = '2026-10-13'
const FINISHED = 'E_ROLL_CALL_FINISHED'

const listOf = (day: RollCallDay) => [entry(day.lea.id, 'absent'), entry(day.pupilOfMartin.id)]

const url = ({ maths }: RollCallDay) => `/api/occurrences/${maths.id}/roll-call`

async function waitUntil(client: ApiClient, day: RollCallDay, date: string) {
  at('07:30', date)
  await renewSession(client, day.teacher, day.martin.id)
  await renewSession(client, day.school.browser, day.school.person.id)
}

test.group('Roll calls | received another day', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are kept when nobody has finished them', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const body = sending(listOf(day))
    await waitUntil(client, day, TUESDAY)
    assert.deepEqual(await finish(day.teacher, day.maths.id, body), { kept: [], ignored: [] })
    const states = await day.statesOf(day.school.browser)
    assert.deepEqual(states, { Léa: 'absent', Nina: 'present' })
    const call = await RollCall.firstOrFail()
    assert.equal(call.finishedAt!.toISODate(), TUESDAY)
    const accesses = await listAccesses()
    assert.deepInclude(accesses.at(-2), { personId: day.martin.id, action: 'attendance.call' })
  })

  test('are kept for seven days', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const body = sending(listOf(day))
    await waitUntil(client, day, NEXT_TUESDAY)
    assert.equal(await refusalOf(day.teacher, day.maths.id, body), 'E_LESSON_NOT_FOUND')
    await waitUntil(client, day, NEXT_MONDAY)
    await finish(day.teacher, day.maths.id, body)
  })

  test('never correct what was finished', async ({ client, assert }) => {
    const day = await openRollCall(client)
    await finish(day.teacher, day.maths.id, sending(listOf(day)))
    await waitUntil(client, day, TUESDAY)
    const again = sending([entry(day.lea.id, 'present', { seen: 1 })])
    assert.equal(await refusalOf(day.teacher, day.maths.id, again), FINISHED)
    const states = await day.statesOf(day.school.browser)
    assert.deepEqual(states, { Léa: 'absent', Nina: 'present' })
  })

  test('get the same answer when the first one was lost', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const body = sending(listOf(day))
    const outcome = await finish(day.teacher, day.maths.id, body)
    await waitUntil(client, day, TUESDAY)
    assert.deepEqual(await finish(day.teacher, day.maths.id, body), outcome)
  })

  test('leave what the school life has noted meanwhile', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const { pupils: _pupils, ...rest } = sending([])
    const { pupilId, ...late } = entry(day.lea.id, 'late')
    const noted = `${url(day)}/pupils/${pupilId}`
    assert.isNull(await codeOf(day.school.browser, 'PUT', noted, { ...rest, ...late }))
    await waitUntil(client, day, TUESDAY)
    const { kept } = await finish(day.teacher, day.maths.id, sending(listOf(day)))
    assert.deepEqual(kept, [day.lea.id])
    const states = await day.statesOf(day.school.browser)
    assert.deepEqual(states, { Léa: 'late', Nina: 'present' })
  })

  test('do not open the list of a past lesson', async ({ client, assert }) => {
    const day = await openRollCall(client)
    await waitUntil(client, day, TUESDAY)
    assert.equal(await codeOf(day.teacher, 'GET', url(day)), 'E_LESSON_NOT_FOUND')
    const { pupils: _pupils, ...rest } = sending([])
    const { pupilId, ...absent } = entry(day.lea.id, 'absent')
    const noted = `${url(day)}/pupils/${pupilId}`
    const code = await codeOf(day.teacher, 'PUT', noted, { ...rest, ...absent })
    assert.equal(code, 'E_LESSON_NOT_FOUND')
  })

  test('only come from who gave the lesson', async ({ client, assert }) => {
    const day = await openRollCall(client, '07:30')
    const sport = await day.lessonOf(day.courses.sport.id)
    assert.isNull(await day.act('PUT', sport, 'cancellation'))
    const choice = { teacherId: day.ali.id, absentId: day.martin.id }
    assert.isNull(await day.act('PUT', day.maths, 'substitute', choice))
    await waitUntil(client, day, TUESDAY)
    const body = sending(listOf(day))
    const zoe = await signInAs(client, day.zoe.id)
    for (const browser of [zoe, day.teacher])
      assert.equal(await refusalOf(browser, day.maths.id, body), 'E_LESSON_NOT_FOUND')
    await finish(await signInAs(client, day.ali.id), day.maths.id, body)
  })

  test('refuse a cancelled lesson', async ({ client, assert }) => {
    const day = await openRollCall(client, '07:30')
    assert.isNull(await day.act('PUT', day.maths, 'cancellation'))
    await waitUntil(client, day, TUESDAY)
    const body = sending(listOf(day))
    assert.equal(await refusalOf(day.teacher, day.maths.id, body), 'E_LESSON_CANCELLED')
  })

  test('are whole for a teacher who can also correct one level', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const { first } = await separateLevels(day)
    const { person } = await signInStaff(client, 'school_life', [first.id])
    await lendRights(person.id, day.martin.id, 'attendance.correct')
    await waitUntil(client, day, TUESDAY)
    await finish(day.teacher, day.maths.id, sending(listOf(day)))
    const states = await day.statesOf(day.school.browser)
    assert.deepEqual(states, { Léa: 'absent', Nina: 'present' })
  })

  test('do not take away a lent right to correct', async ({ client, assert }) => {
    const day = await openRollCall(client)
    await finish(day.teacher, day.maths.id, sending(listOf(day)))
    const { second } = await separateLevels(day)
    const { person } = await signInStaff(client, 'school_life', [second.id])
    await lendRights(person.id, day.martin.id, 'attendance.correct')
    await waitUntil(client, day, TUESDAY)
    await Enrolment.query().where('pupilId', day.lea.id).update({ groupId: day.classOfPaul.id })
    const again = sending([entry(day.pupilOfMartin.id, 'absent', { seen: 1 })])
    await finish(day.teacher, day.maths.id, again)
    const states = await day.statesOf(day.school.browser)
    assert.equal(states['Nina'], 'absent')
  })

  test('never replace a note, even with the right version', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const { pupils: _pupils, ...rest } = sending([])
    const { pupilId, ...late } = entry(day.lea.id, 'late')
    const noted = `${url(day)}/pupils/${pupilId}`
    assert.isNull(await codeOf(day.school.browser, 'PUT', noted, { ...rest, ...late }))
    await waitUntil(client, day, TUESDAY)
    const list = [entry(day.lea.id, 'present', { seen: 1 }), entry(day.pupilOfMartin.id)]
    const { kept } = await finish(day.teacher, day.maths.id, sending(list))
    assert.deepEqual(kept, [day.lea.id])
    const states = await day.statesOf(day.school.browser)
    assert.deepEqual(states, { Léa: 'late', Nina: 'present' })
  })

  test('only come through a loan that covered the day', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const loan = await lendRights(day.martin.id, day.zoe.id, 'attendance.call')
    await waitUntil(client, day, TUESDAY)
    const zoe = await signInAs(client, day.zoe.id)
    const body = sending(listOf(day))
    await Delegation.query().where('id', loan.id).update({ startsOn: TUESDAY })
    assert.equal(await refusalOf(zoe, day.maths.id, body), 'E_LESSON_NOT_FOUND')
    await Delegation.query().where('id', loan.id).update({ startsOn: '2026-10-05' })
    await finish(zoe, day.maths.id, body)
  })
})
