import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Course from '#models/course'
import HeadTeacher from '#models/head_teacher'
import Level from '#models/level'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import Site from '#models/site'
import Subject from '#models/subject'
import Term from '#models/term'
import TermPlan from '#models/term_plan'
import { findSubject } from '#tests/helpers/courses'
import { createPerson, createStructure } from '#tests/helpers/people'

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

test.group('Course tables', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('keep a course and its groups in the same year', async ({ assert }) => {
    const { year, classA } = await createStructure()
    const next = await SchoolYear.create({
      name: '2027-2028',
      startsOn: '2027-09-01',
      endsOn: '2028-08-31',
    })
    const subject = await findSubject('Maths')
    const course = await Course.create({ schoolYearId: next.id, subjectId: subject.id })
    const link = (yearId: string) =>
      outcome(
        db
          .table('course_groups')
          .insert({ course_id: course.id, group_id: classA.id, school_year_id: yearId })
      )
    assert.equal(await link(next.id), FOREIGN_KEY)
    assert.equal(await link(year.id), FOREIGN_KEY)
    assert.equal(await outcome(subject.delete()), FOREIGN_KEY)
    const empty = { schoolYearId: next.id, subjectId: subject.id, weeklyMinutes: 0 }
    assert.equal(await outcome(Course.create(empty)), CHECK)
  })

  test('give several head teachers to a class, and none to a group', async ({ assert }) => {
    const { classA, group: spanish } = await createStructure()
    const [one, two] = [await createPerson(), await createPerson()]
    const write = (teacherId: string, groupId: string) =>
      outcome(HeadTeacher.create({ teacherId, groupId, startsOn: '2026-09-01' }))
    assert.equal(await write(one.id, classA.id), 'accepted')
    assert.equal(await write(two.id, classA.id), 'accepted')
    assert.equal(await write(two.id, classA.id), EXCLUSION)
    assert.equal(await write(one.id, spanish.id), FOREIGN_KEY)
  })
})

test.group('Structure tables', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('takes two cases of a name for the same one', async ({ assert }) => {
    const subject = { shortName: 'Maths', colour: 1 }
    assert.equal(await outcome(Subject.create({ ...subject, name: 'Maths' })), 'accepted')
    assert.equal(await outcome(Subject.create({ ...subject, name: 'MATHS' })), UNIQUE)
    assert.equal(await outcome(Subject.create({ ...subject, name: 'Éco', colour: 15 })), CHECK)
    assert.equal(await outcome(Level.create({ name: 'Seconde', position: 1 })), 'accepted')
    assert.equal(await outcome(Level.create({ name: 'seconde', position: 2 })), UNIQUE)
  })

  test('accepts the same room name on two sites', async ({ assert }) => {
    const main = await Site.create({ name: 'Principal' })
    const other = await Site.create({ name: 'Annexe' })
    const write = (siteId: string, capacity: number | null = null) =>
      outcome(Room.create({ siteId, name: 'B204', capacity }))
    assert.equal(await write(main.id), 'accepted')
    assert.equal(await write(other.id, 30), 'accepted')
    assert.equal(await write(main.id), UNIQUE)
    assert.equal(await outcome(Room.create({ siteId: main.id, name: 'X', capacity: 0 })), CHECK)
    assert.equal(await outcome(main.delete()), FOREIGN_KEY)
  })

  test('compares the terms of a plan once they are all written', async ({ assert }) => {
    const { year } = await createStructure()
    const plan = await TermPlan.create({ schoolYearId: year.id, name: 'Trimestres' })
    const base = { termPlanId: plan.id }
    const first = await Term.create({
      ...base,
      name: 'T1',
      startsOn: '2026-09-01',
      endsOn: '2026-11-30',
    })
    const second = await Term.create({
      ...base,
      name: 'T2',
      startsOn: '2026-12-01',
      endsOn: '2027-02-28',
    })
    const crossing = Term.create({
      ...base,
      name: 'X',
      startsOn: '2026-11-30',
      endsOn: '2026-12-01',
    })
    assert.equal(await outcome(crossing), EXCLUSION)

    await db.transaction(async (trx) => {
      await first.useTransaction(trx).merge({ endsOn: '2026-12-15' }).save()
      await second.useTransaction(trx).merge({ startsOn: '2026-12-16' }).save()
    })
    const { startsOn } = await Term.findOrFail(second.id)
    assert.equal(startsOn, '2026-12-16')
  })

  test('gives one plan to a level in a year', async ({ assert }) => {
    const { year, level } = await createStructure()
    const next = await SchoolYear.create({
      name: '2027-2028',
      startsOn: '2027-09-01',
      endsOn: '2028-08-31',
    })
    const plans = await TermPlan.createMany([
      { schoolYearId: year.id, name: 'Trimestres' },
      { schoolYearId: year.id, name: 'Semestres' },
      { schoolYearId: next.id, name: 'Trimestres' },
    ])
    const link = (plan: TermPlan, schoolYearId = plan.schoolYearId) =>
      outcome(
        db
          .table('term_plan_levels')
          .insert({ term_plan_id: plan.id, school_year_id: schoolYearId, level_id: level.id })
      )
    assert.equal(await link(plans[0]), 'accepted')
    assert.equal(await link(plans[1]), UNIQUE)
    assert.equal(await link(plans[1], next.id), FOREIGN_KEY)
    assert.equal(await link(plans[2]), 'accepted')
    assert.equal(await outcome(level.delete()), FOREIGN_KEY)
  })
})
