import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import DaySlot from '#models/day_slot'
import Lesson from '#models/lesson'
import Timetable from '#models/timetable'
import WeekKind from '#models/week_kind'
import { findCourse } from '#tests/helpers/courses'
import { createPerson, createStructure } from '#tests/helpers/people'
import { createNextYear } from '#tests/helpers/timetables'

const CHECK = '23514'
const EXCLUSION = '23P01'
const FOREIGN_KEY = '23503'
const UNIQUE = '23505'

/**
 * Returns the PostgreSQL code of the refusal, or "accepted"
 */
async function outcome(write: Promise<unknown>) {
  return write.then(
    () => 'accepted',
    (error) => error.code
  )
}

async function setup() {
  const { year, classA } = await createStructure()
  const course = await findCourse(classA.id, 'Maths')
  const dates = { startsOn: '2026-09-01', endsOn: '2026-12-31' }
  const draft = { schoolYearId: year.id, state: 'draft' as const, ...dates }
  const timetable = await Timetable.create({ ...draft, name: 'Rentrée' })
  const lesson = {
    timetableId: timetable.id,
    schoolYearId: year.id,
    courseId: course.id,
    slotCount: 1,
    countedMinutes: 60,
    weeks: 'all' as const,
  }
  return { year, classA, draft, timetable, lesson }
}

test.group('Timetable tables', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('keep the slots of a day apart', async ({ assert }) => {
    const { year } = await setup()
    const write = (weekday: number, startMinute: number, endMinute: number, countedMinutes = 60) =>
      outcome(
        DaySlot.create({ schoolYearId: year.id, weekday, startMinute, endMinute, countedMinutes })
      )
    assert.equal(await write(1, 480, 535), 'accepted')
    assert.equal(await write(1, 535, 590), 'accepted')
    assert.equal(await write(2, 480, 535), 'accepted')
    assert.equal(await write(1, 500, 520), EXCLUSION)
    assert.equal(await write(3, 535, 480), CHECK)
    assert.equal(await write(3, 480, 480), CHECK)
    assert.equal(await write(3, 1400, 1441), CHECK)
    assert.equal(await write(8, 480, 535), CHECK)
    assert.equal(await write(3, 480, 535, 0), CHECK)
  })

  test('give one kind to a week, named by its Monday', async ({ assert }) => {
    const { year } = await setup()
    const write = (monday: string, kind: string) =>
      outcome(WeekKind.create({ schoolYearId: year.id, monday, kind: kind as 'a' }))
    assert.equal(await write('2026-09-07', 'a'), 'accepted')
    assert.equal(await write('2026-09-07', 'b'), UNIQUE)
    assert.equal(await write('2026-09-08', 'a'), CHECK)
    assert.equal(await write('2026-09-14', 'c'), CHECK)
  })

  test('publish a single timetable for a day', async ({ assert }) => {
    const { draft } = await setup()
    const write = (name: string, state: 'draft' | 'published', startsOn = '2026-09-01') =>
      outcome(Timetable.create({ ...draft, name, state, startsOn }))
    assert.equal(await write('RENTRÉE', 'draft'), UNIQUE)
    assert.equal(await write('One', 'published'), 'accepted')
    assert.equal(await write('Two', 'published', '2026-12-31'), EXCLUSION)
    assert.equal(await write('Two', 'draft'), 'accepted')
    assert.equal(await write('Three', 'draft', '2027-01-01'), CHECK)
  })

  test('keep a lesson, its timetable and its course in the same year', async ({ assert }) => {
    const { lesson, classA, draft } = await setup()
    const next = await createNextYear()
    const other = await Timetable.create({ ...draft, schoolYearId: next.id, name: 'Next' })
    const write = (values: object) => outcome(Lesson.create({ ...lesson, ...values }))
    assert.equal(await write({}), 'accepted')
    assert.equal(await write({ timetableId: other.id }), FOREIGN_KEY)
    assert.equal(await write({ timetableId: other.id, schoolYearId: next.id }), FOREIGN_KEY)
    const { id } = await Lesson.create(lesson)
    const link = (yearId: string) =>
      outcome(
        db
          .table('lesson_groups')
          .insert({ lesson_id: id, group_id: classA.id, school_year_id: yearId })
      )
    assert.equal(await link(next.id), FOREIGN_KEY)
    assert.equal(await link(lesson.schoolYearId), 'accepted')
  })

  test('place a lesson entirely or not at all', async ({ assert }) => {
    const { lesson } = await setup()
    const write = (values: object) => outcome(Lesson.create({ ...lesson, ...values }))
    const place = { weekday: 1, startMinute: 480, endMinute: 535 }
    assert.equal(await write({ ...place, isLocked: true }), 'accepted')
    assert.equal(await write({ weekday: 1 }), CHECK)
    assert.equal(await write({ ...place, endMinute: null }), CHECK)
    assert.equal(await write({ ...place, endMinute: 480 }), CHECK)
    assert.equal(await write({ isLocked: true }), CHECK)
    assert.equal(await write({ weeks: 'c' }), CHECK)
    assert.equal(await write({ slotCount: 0 }), CHECK)
    assert.equal(await write({ countedMinutes: 0 }), CHECK)
  })

  test('remove the links of a lesson with it, and nothing else', async ({ assert }) => {
    const { lesson, timetable } = await setup()
    const teacher = await createPerson()
    const row = await Lesson.create(lesson)
    await row.related('teachers').attach([teacher.id])
    assert.equal(await outcome(teacher.delete()), FOREIGN_KEY)
    await timetable.delete()
    assert.isNull(await Lesson.first())
    assert.isEmpty(await db.from('lesson_teachers'))
  })
})
