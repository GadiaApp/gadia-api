import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Absence from '#models/absence'
import { MONDAY } from '#tests/helpers/days'
import {
  at,
  entry,
  finish,
  openRollCall,
  sending,
  type RollCallDay,
} from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

/** Maths at eight, English at nine, Spanish at ten past ten */
async function openMorning(day: RollCallDay) {
  const english = await day.lessonOf(day.courses.english.id)
  const spanish = await day.lessonOf(day.courses.spanish.id)
  at('10:20')
  return { english, spanish }
}

/** The school life can call every lesson */
const call = (day: RollCallDay, lessonId: string, states: [string, string, object?][]) =>
  finish(
    day.school.browser,
    lessonId,
    sending(states.map(([id, state, values]) => entry(id, state, values)))
  )

const read = async (pupilId: string) => {
  const rows = await Absence.query().where('pupilId', pupilId).orderBy('startMinute')
  return rows.map(({ heldOn, startMinute, endMinute, isOver, voidedAt }) => [
    heldOn,
    startMinute,
    endMinute,
    isOver ? 'over' : 'open',
    ...(voidedAt ? ['voided'] : []),
  ])
}

test.group('Absences | from the roll calls', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('begin with a roll call, and end when the pupil is seen', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const nina = day.pupilOfMartin.id
    await finish(day.teacher, day.maths.id, sending([entry(day.lea.id), entry(nina, 'absent')]))
    assert.deepEqual(await read(nina), [[MONDAY, 480, 535, 'open']])
    assert.deepEqual(await read(day.lea.id), [])
    const { spanish } = await openMorning(day)
    const everybody = [day.lea.id, nina, day.paul.id]
    await call(
      day,
      spanish.id,
      everybody.map((id) => [id, 'present'])
    )
    assert.deepEqual(await read(nina), [[MONDAY, 480, 535, 'over']])
  })

  test('are the same when the roll calls come in another order', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const nina = day.pupilOfMartin.id
    const { english } = await openMorning(day)
    await call(day, english.id, [
      [day.lea.id, 'present'],
      [nina, 'absent'],
    ])
    await call(day, day.maths.id, [
      [day.lea.id, 'present'],
      [nina, 'absent'],
    ])
    const [[, start, end]] = await read(nina)
    assert.deepEqual([start, end], [480, english.endMinute])
  })

  test('disappear with a correction, but keep what was decided', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const nina = day.pupilOfMartin.id
    const list = (state: string, seen = 0) => sending([entry(nina, state, { seen })])
    await finish(day.teacher, day.maths.id, list('absent'))
    await finish(day.teacher, day.maths.id, list('late', 1))
    assert.deepEqual(await read(nina), [])
    await finish(day.teacher, day.maths.id, list('absent', 2))
    await Absence.query().update({ comment: 'Sa mère a appelé' })
    await finish(day.teacher, day.maths.id, list('present', 3))
    assert.deepEqual(await read(nina), [[MONDAY, 480, 535, 'open', 'voided']])
    await finish(day.teacher, day.maths.id, list('absent', 4))
    const row = await Absence.firstOrFail()
    assert.deepEqual([row.voidedAt, row.isToReview, row.comment], [null, true, 'Sa mère a appelé'])
  })

  test('are one for two roll calls sent together', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const nina = day.pupilOfMartin.id
    const { english } = await openMorning(day)
    const zoe = await signInAs(client, day.zoe.id)
    const list = () => sending([entry(day.lea.id), entry(nina, 'absent')])
    await Promise.all([
      finish(day.school.browser, day.maths.id, list()),
      finish(zoe, english.id, list()),
    ])
    assert.lengthOf(await read(nina), 1)
  })
})
