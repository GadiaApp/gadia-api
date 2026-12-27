import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Attendance from '#models/attendance'
import Occurrence from '#models/occurrence'
import RollCall from '#models/roll_call'
import { publishDay } from '#tests/helpers/days'
import { onSchoolDay } from '#tests/helpers/school_day'

const CHECK = '23514'
const FOREIGN_KEYS = ['23001', '23503']
const UNIQUE = '23505'

async function outcome(write: Promise<unknown>) {
  return write.then(
    () => 'accepted',
    (error) => error.code
  )
}

test.group('Roll call tables', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('keep one roll call for a lesson, and one line for a pupil', async ({ client, assert }) => {
    const day = await publishDay(client)
    const { id: occurrenceId } = await day.lessonOf(day.courses.maths.id)
    const call = await RollCall.create({ occurrenceId })
    assert.equal(await outcome(RollCall.create({ occurrenceId })), UNIQUE)

    const link = { rollCallId: call.id, pupilId: day.lea.id, notedBy: day.martin.id }
    const write = (values: object) =>
      outcome(Attendance.create({ ...link, state: 'present', isFromSchool: false, ...values }))
    const nina = { pupilId: day.pupilOfMartin.id }
    assert.equal(await write({ ...nina, state: 'late' }), CHECK)
    assert.equal(await write({ ...nina, lateMinutes: 5 }), CHECK)
    assert.equal(await write({ ...nina, state: 'late', lateMinutes: 0 }), CHECK)
    assert.equal(await write({ ...nina, exitMinute: 500 }), CHECK)
    assert.equal(await write({ ...nina, returnMinute: 500 }), CHECK)
    assert.equal(
      await write({ ...nina, exitMinute: 500, exitTo: 'infirmary', returnMinute: 499 }),
      CHECK
    )
    assert.equal(
      await write({ ...nina, state: 'absent', exitMinute: 500, exitTo: 'infirmary' }),
      CHECK
    )
    assert.equal(await write({}), 'accepted')
    assert.equal(await write({}), UNIQUE)
    assert.equal(await write({ ...nina, state: 'late', lateMinutes: 5 }), 'accepted')
  })

  test('never lose a lesson that was called', async ({ client, assert }) => {
    const day = await publishDay(client)
    const lesson = await day.lessonOf(day.courses.maths.id)
    await RollCall.create({ id: randomUUID(), occurrenceId: lesson.id })
    assert.include(FOREIGN_KEYS, await outcome(Occurrence.query().where('id', lesson.id).delete()))
  })
})
