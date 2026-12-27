import { test } from '@japa/runner'
import ace from '@adonisjs/core/services/ace'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import { readSchedule } from '#services/schedules'
import { onSchoolDay } from '#tests/helpers/school_day'
import { readRules } from '#services/timetable_rules'
import Account from '#models/account'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Guardianship from '#models/guardianship'
import HeadTeacher from '#models/head_teacher'
import Person from '#models/person'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import StaffRole from '#models/staff_role'
import Subject from '#models/subject'
import Teaching from '#models/teaching'
import { readSlots, readWeeks } from '#services/school_hours'
import { listTimetables, readLessons } from '#services/timetable_directory'
import { activeOn, today } from '#services/calendar'
import { buildDemoSchool } from '#services/demo_school/build'
import { saveDemoSchool } from '#services/demo_school/save'
import { findCourse } from '#tests/helpers/courses'
import { createPerson } from '#tests/helpers/people'

const DAY = '2026-12-23'

async function count(table: string) {
  const [{ total }] = await db.from(table).count('* as total')
  return Number(total)
}

test.group('Fictional school | content', () => {
  const school = buildDemoSchool(DAY)
  const classes = school.groups.filter(({ kind }) => kind === 'class')
  const classLinks = school.enrolments.filter(({ kind }) => kind === 'class')
  const pupilIds = new Set(classLinks.map(({ pupilId }) => pupilId))

  test('has the expected size', ({ assert }) => {
    assert.lengthOf(classes, 20)
    assert.lengthOf(school.groups, 32)
    assert.equal(pupilIds.size, 600)
    for (const { id } of classes) {
      assert.lengthOf(
        classLinks.filter(({ groupId }) => groupId === id),
        30
      )
    }
    assert.equal(new Set(school.teachings.map(({ teacherId }) => teacherId)).size, 51)
    assert.lengthOf(school.staffRoles, 8)
    assert.lengthOf(school.staffRoleLevels, 1)
    const guardians = new Set(school.guardianships.map(({ guardianId }) => guardianId))
    assert.closeTo(guardians.size, 900, 50)
    assert.equal(school.people.length, 600 + guardians.size - 1 + 51 + 8)
  })

  test('is the same at each creation', ({ assert }) => {
    assert.deepEqual(buildDemoSchool('2027-08-31'), school)
    assert.notEqual(buildDemoSchool('2027-09-01').schoolYear.id, school.schoolYear.id)
  })

  test('gives a guardian to each pupil', ({ assert }) => {
    const withGuardian = new Set(school.guardianships.map(({ pupilId }) => pupilId))
    assert.sameMembers([...withGuardian], [...pupilIds])
    const levels = new Set(school.guardianships.map(({ access }) => access))
    assert.sameMembers([...levels], ['full', 'follow', 'none'])
  })

  test('mixes classes in the groups', ({ assert }) => {
    const classOf = new Map(classLinks.map(({ pupilId, groupId }) => [pupilId, groupId]))
    for (const { id } of school.groups.filter(({ kind }) => kind === 'group')) {
      const members = school.enrolments.filter(({ groupId }) => groupId === id)
      assert.isAbove(new Set(members.map(({ pupilId }) => classOf.get(pupilId))).size, 1)
    }
  })

  test('has pupils of age, a private address and namesakes', ({ assert }) => {
    const pupils = school.people.filter(({ id }) => pupilIds.has(id))
    assert.lengthOf(
      pupils.filter(({ birthDate }) => birthDate! <= '2008-09-01'),
      10
    )
    assert.lengthOf(
      school.people.filter(({ isContactConfidential }) => isContactConfidential),
      1
    )
    const namesakes = pupils.filter(
      ({ firstName, lastName }) => firstName === 'Paul' && lastName === 'Martin'
    )
    assert.isAtLeast(namesakes.length, 2)
  })

  test('only uses reserved addresses and numbers', ({ assert }) => {
    for (const { contactEmail, phone } of school.people) {
      if (contactEmail) assert.match(contactEmail, /@example\.test$/)
      if (phone) assert.match(phone, /^\+33 6 39 98 \d\d \d\d$/)
    }
  })
})

test.group('Fictional school | database', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group, DAY)

  test('has a calendar, subjects and rooms', async ({ assert }) => {
    await saveDemoSchool(DAY)
    const year = await SchoolYear.query()
      .preload('termPlans', (plans) => plans.preload('terms').preload('levels'))
      .preload('closures')
      .firstOrFail()
    const plans = year.termPlans.map(({ name, terms, levels }) => [
      name,
      terms.length,
      levels.length,
    ])
    assert.sameDeepMembers(plans, [
      ['Trimestres', 3, 2],
      ['Semestres', 2, 1],
    ])
    const periods = [...year.closures, ...year.termPlans.flatMap(({ terms }) => terms)]
    for (const { startsOn, endsOn } of periods) {
      assert.isTrue(year.startsOn <= startsOn && endsOn <= year.endsOn)
    }
    assert.lengthOf(year.closures, 7)

    const subjects = await Subject.all()
    const courses = await Course.query().preload('groups').preload('teachings')
    assert.equal(new Set(courses.map(({ subjectId }) => subjectId)).size, subjects.length)
    for (const { groups, teachings } of courses) {
      assert.lengthOf(groups, 1)
      assert.isNotEmpty(teachings)
    }
    const heads = await HeadTeacher.query().preload('group')
    assert.equal(new Set(heads.map(({ groupId }) => groupId)).size, 20)
    const rooms = await Room.query().preload('types')
    assert.lengthOf(rooms, 30)
    for (const { types } of rooms) assert.lengthOf(types, 1)
  })

  test('has its hours, its weeks and a draft that shares out every course', async ({ assert }) => {
    await saveDemoSchool(DAY)
    const { id } = await SchoolYear.firstOrFail()
    const { slots } = await readSlots(id)
    assert.lengthOf(slots, 36)
    const { limits, lunch } = await readRules(id)
    assert.lengthOf(limits, 3)
    assert.equal(lunch?.freeMinutes, 45)
    const { weeks } = await readWeeks(id)
    assert.isTrue(weeks.every(({ kind, isOpen }) => isOpen === (kind !== null)))
    const timetables = await listTimetables(id)
    assert.sameMembers(
      timetables.map(({ state }) => state),
      ['published', 'draft']
    )
    const draft = timetables.find(({ state }) => state === 'draft')!
    assert.isBelow(draft.unplacedCount, draft.lessonCount / 10)
    const { lessons, courses } = await readLessons(draft.id)
    const days = { from: '2027-01-11', to: '2027-01-15' }
    const { lessons: week } = await readSchedule({ kind: 'school' }, days)
    assert.isAbove(week.length, 300)
    assert.isTrue(week.every(({ teachers }) => teachers.length > 0))
    assert.isTrue(courses.every(({ remainingMinutes }) => remainingMinutes === 0))
    assert.sameMembers([...new Set(lessons.map(({ weeks: kind }) => kind))], ['all', 'a', 'b'])
  })

  test('is saved with an account for everyone', async ({ assert }) => {
    const start = Date.now()
    const accounts = await saveDemoSchool(DAY)
    assert.isBelow(Date.now() - start, 10_000)
    assert.isAbove(accounts.length, 5)

    assert.equal(await count('people'), await count('accounts'))
    assert.equal(await count('groups'), 32)
    assert.lengthOf(await Enrolment.query().where('kind', 'class'), 600)

    const martin = await Person.query()
      .where({ firstName: 'Claire', lastName: 'Martin' })
      .preload('teachings', (query) =>
        query.preload('course', (course) => course.preload('groups'))
      )
      .preload('wards', (query) =>
        query.preload('pupil', (pupil) =>
          pupil.preload('enrolments', (link) => link.where('kind', 'class').preload('group'))
        )
      )
      .firstOrFail()
    const taught = martin.teachings.flatMap(({ course }) => course.groups.map(({ name }) => name))
    assert.include(taught, '2de B')
    assert.notInclude(taught, '1re A')
    assert.sameMembers(
      martin.wards.map(({ pupil }) => `${pupil.firstName} ${pupil.enrolments[0].group.name}`),
      ['Paul 1re A', 'Léa 2de B']
    )

    const classB = await Group.findByOrFail('name', '2de B')
    const maths = await findCourse(classB.id, 'Mathématiques')
    const teachers = (day: string) => activeOn(Teaching.query().where({ courseId: maths.id }), day)
    assert.lengthOf(await teachers('2027-03-02'), 1)
    assert.lengthOf(await teachers('2027-03-10'), 2)
    assert.lengthOf(await teachers('2027-03-22'), 1)

    const limited = await StaffRole.query().has('levels').preload('levels').firstOrFail()
    assert.deepEqual(
      limited.levels.map(({ name }) => name),
      ['Seconde']
    )
  })

  test('is created by a command, for the current year', async ({ assert }) => {
    const command = await ace.exec('demo:school', [])
    assert.equal(command.exitCode, 0)
    const login = await Account.findBy('login', 'claire.martin')
    assert.isNotNull(login)
    const current = await activeOn(Guardianship.query(), today())
    assert.isNotEmpty(current)
  })

  test('is refused when someone already exists', async ({ assert }) => {
    await createPerson()
    const command = await ace.exec('demo:school', [])
    assert.equal(command.exitCode, 1)
    assert.match(command.error.message, /already contains people/)
    assert.equal(await count('people'), 1)
    assert.equal(await count('school_years'), 0)
  })
})
