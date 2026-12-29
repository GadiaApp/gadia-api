import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Level from '#models/level'
import Occurrence from '#models/occurrence'
import SecurityEvent from '#models/security_event'
import StaffRole from '#models/staff_role'
import { addGroup, goTo, MONDAY, publishDay } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const TUESDAY = '2026-10-06'
const FRIDAY_NIGHT = '2026-10-02T20:30:00Z'

type Day = Awaited<ReturnType<typeof publishDay>>

async function setLevels({ classB, classOfPaul }: Day) {
  const [second, first] = await Level.createMany([
    { name: '2de', position: 11 },
    { name: '1re', position: 12 },
  ])
  await classB.merge({ levelId: second.id }).save()
  await classOfPaul.merge({ levelId: first.id }).save()
  return { second, first }
}

const morningOf = (groupId: string) => ({
  groupId,
  startsOn: MONDAY,
  startMinute: 480,
  endsOn: MONDAY,
  endMinute: 720,
})

test.group('Day | safety of the pupils', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('a lent right opens nothing beyond the levels of one’s own right', async ({
    client,
    assert,
  }) => {
    const day = await publishDay(client)
    await day.courses.spanish.related('groups').detach([day.classB.id])
    const { first } = await setLevels(day)
    const role = await StaffRole.create({
      personId: day.ines.id,
      role: 'school_life',
      startsOn: '2020-01-01',
    })
    await role.related('levels').attach([first.id])
    await lendRights(day.manager.id, day.ines.id, 'timetable.change')
    const browser = await signInAs(client, day.ines.id)
    const lesson = await day.lessonOf(day.courses.maths.id)
    const choice = { teacherId: day.ines.id, absentId: day.martin.id }
    assert.equal(await day.act('PUT', lesson, 'substitute', choice, browser), 'E_LASTING_GAIN')
  })

  test('a substitute does not carry the lesson to another day', async ({ client, assert }) => {
    const day = await publishDay(client)
    const lesson = await day.lessonOf(day.courses.maths.id)
    const choice = { teacherId: day.ines.id, absentId: day.martin.id }
    assert.isNull(await day.act('PUT', lesson, 'substitute', choice))
    await lendRights(day.manager.id, day.ines.id, 'timetable.change')
    const browser = await signInAs(client, day.ines.id)
    const place = { day: TUESDAY, startMinute: 480 }
    assert.equal(await day.act('PUT', lesson, 'place', place, browser), 'E_LASTING_GAIN')
    assert.isNull(await day.act('PUT', lesson, 'place', place))
    const events = await SecurityEvent.query().where('kind', 'substitute_named')
    assert.sameMembers(
      events.map(({ detail }) => detail?.split(' | ').at(-1)),
      [MONDAY, TUESDAY]
    )
  })

  test('a role limited to levels only follows the teachers of these levels', async ({
    client,
    assert,
  }) => {
    const day = await publishDay(client)
    const { second } = await setLevels(day)
    const { id } = await day.declare(day.ali.id)
    await day.declare(day.martin.id)
    const { browser } = await signInStaff(client, 'school_life', [second.id])
    const { absences } = await dataOf(browser, 'GET', `/api/days/${MONDAY}`)
    assert.deepEqual(
      absences.map(({ teacher }: any) => teacher.id),
      [day.martin.id]
    )
    const url = `/api/teacher-absences/${id}`
    assert.equal(await codeOf(browser, 'DELETE', url), 'E_ABSENCE_NOT_FOUND')
    const { groupId: _groupId, ...period } = morningOf('')
    const next = { ...period, startsOn: TUESDAY, endsOn: TUESDAY, teacherIds: [day.ali.id] }
    assert.equal(await codeOf(browser, 'POST', '/api/teacher-absences', next), 'E_TEACHER_REFUSED')
  })
})

test.group('Day | nothing before the morning', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  async function atNight(client: Parameters<typeof publishDay>[0]) {
    const day = await publishDay(client)
    const lesson = await day.lessonOf(day.courses.maths.id)
    const english = await day.lessonOf(day.courses.english.id)
    const before = await day.declareOuting()
    goTo(FRIDAY_NIGHT)
    const { browser: staff } = await signInStaff(client, 'school_life')
    const { browser: manager } = await signInStaff(client, 'management')
    const family = await signInAs(client, day.lea.id)
    const read = (from = MONDAY, to = '2026-10-11') =>
      dataOf(family, 'GET', `/api/pupils/${day.lea.id}/schedule?from=${from}&to=${to}`)
    return { ...day, lesson, english, before, staff, manager, read }
  }

  test('the next lesson does not tell that the first one is cancelled', async ({
    client,
    assert,
  }) => {
    const night = await atNight(client)
    assert.isNull(await night.act('PUT', night.lesson, 'cancellation', {}, night.staff))
    const { next } = await night.read('2026-09-28', '2026-10-04')
    assert.deepEqual([next.date, next.startMinute], [MONDAY, 480])
  })

  test('a new closure waits with its lessons', async ({ client, assert }) => {
    const night = await atNight(client)
    const closure = { name: 'Pont', kind: 'bridge', startsOn: MONDAY, endsOn: MONDAY }
    const url = `/api/years/${night.yearId}/closures`
    assert.isNull(await codeOf(night.manager, 'POST', url, closure))
    const seen = await night.read()
    assert.isEmpty(seen.closures)
    assert.lengthOf(seen.lessons, 3)
    goTo('2026-10-05T07:01:00Z')
    const morning = await signInAs(client, night.lea.id)
    const later = await dataOf(
      morning,
      'GET',
      `/api/pupils/${night.lea.id}/schedule?from=${MONDAY}&to=2026-10-11`
    )
    assert.lengthOf(later.closures, 1)
    assert.isEmpty(later.lessons)
  })

  test('the end of an outing waits too', async ({ client, assert }) => {
    const night = await atNight(client)
    const url = `/api/group-absences/${night.before.id}/remove`
    assert.isNull(await codeOf(night.staff, 'POST', url, { isUrgent: false }))
    const { lessons } = await night.read()
    const spanish = lessons.find(({ subject }: any) => subject.name === 'Espagnol')
    assert.isTrue(spanish.isAway)
    const { outings } = await dataOf(night.staff, 'GET', `/api/days/${MONDAY}`)
    assert.isEmpty(outings)
    const again = await codeOf(night.staff, 'POST', url, { isUrgent: false })
    assert.equal(again, 'E_ABSENCE_NOT_FOUND')
  })
})

test.group('Day | consistency', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('an urgent change also shows what the same pupils were waiting for', async ({
    client,
    assert,
  }) => {
    const day = await publishDay(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    const english = await day.lessonOf(day.courses.english.id)
    goTo(FRIDAY_NIGHT)
    const { browser: staff } = await signInStaff(client, 'school_life')
    const family = await signInAs(client, day.lea.id)
    const other = { id: english.id, version: english.version }
    assert.isNull(await day.act('POST', maths, 'exchange', { other }, staff))
    assert.isNull(await day.act('PUT', maths, 'cancellation', { isUrgent: true }, staff))
    const { lessons } = await dataOf(
      family,
      'GET',
      `/api/pupils/${day.lea.id}/schedule?from=${MONDAY}&to=${MONDAY}`
    )
    assert.deepEqual(lessons.map(({ id, startMinute }: any) => [id, startMinute]).slice(0, 2), [
      [english.id, 480],
      [maths.id, 540],
    ])
  })

  test('two classes that are out cancel the lesson that they share', async ({ client, assert }) => {
    const day = await publishDay(client)
    const { browser } = day.school
    const spanish = await day.lessonOf(day.courses.spanish.id)
    const isCancelled = async () => {
      await spanish.refresh()
      return spanish.isCancelled
    }
    const first = await dataOf(browser, 'POST', '/api/group-absences', morningOf(day.classB.id))
    assert.isFalse(await isCancelled())
    const outing = morningOf(day.classOfPaul.id)
    const second = await dataOf(browser, 'POST', '/api/group-absences', outing)
    assert.isTrue(await isCancelled())
    const end = { isUrgent: true }
    await dataOf(browser, 'POST', `/api/group-absences/${first.id}/remove`, end)
    assert.isFalse(await isCancelled())
    await dataOf(browser, 'POST', `/api/group-absences/${second.id}/remove`, end)
    assert.isFalse(await isCancelled())
  })

  test('the end of an outing leaves cancelled a lesson whose teacher is taken', async ({
    client,
    assert,
  }) => {
    const day = await publishDay(client)
    const { browser } = day.school
    const outing = await dataOf(browser, 'POST', '/api/group-absences', morningOf(day.classB.id))
    const sport = await day.lessonOf(day.courses.sport.id)
    const choice = { teacherId: day.martin.id, absentId: day.ali.id }
    assert.isNull(await day.act('PUT', sport, 'substitute', choice))
    const url = `/api/group-absences/${outing.id}/remove`
    const { keptCancelled } = await dataOf(browser, 'POST', url, { isUrgent: true })
    const maths = await day.lessonOf(day.courses.maths.id)
    assert.deepEqual(keptCancelled, [maths.id])
    assert.isTrue(maths.isCancelled)
    const english = await day.lessonOf(day.courses.english.id)
    assert.isFalse(english.isCancelled)
  })

  test('the past stays closed to a lent right', async ({ client, assert }) => {
    const day = await publishDay(client)
    const lesson = await day.lessonOf(day.courses.maths.id)
    await lendRights(day.manager.id, day.zoe.id, 'timetable.change')
    goTo('2026-10-05T10:30:00Z')
    const browser = await signInAs(client, day.zoe.id)
    assert.equal(await day.act('PUT', lesson, 'cancellation', {}, browser), 'E_LESSON_BEGUN')
  })

  test('a group of one’s own in an outing changes nothing for the others', async ({
    client,
    assert,
  }) => {
    const day = await publishDay(client)
    const club = await addGroup(day.yearId, 'Club', [day.lea.id])
    await dataOf(day.school.browser, 'POST', '/api/group-absences', morningOf(club.id))
    const cancelled = await Occurrence.query().where('isCancelled', true)
    assert.isEmpty(cancelled)
  })
})
