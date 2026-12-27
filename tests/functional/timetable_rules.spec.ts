import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Group from '#models/group'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import Teaching from '#models/teaching'
import Site from '#models/site'
import { findCourse, findSubject } from '#tests/helpers/courses'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createDraft, createNextYear, HOUR } from '#tests/helpers/timetables'

const HOURS = { weekday: 1, startMinute: 480, endMinute: 535, weeks: 'all', isRequired: true }

/**
 * Sends each change with the version that the former one left
 */
async function openRules({ browser, year }: Awaited<ReturnType<typeof createDraft>>) {
  const url = `${year}/rules`
  const read = () => dataOf(browser, 'GET', url)
  const send = async (part: string, body: object) => {
    const { version } = await read()
    return codeOf(browser, 'PUT', `${url}/${part}`, { version, ...body })
  }
  return { url, read, send }
}

test.group('Timetable rules', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('give the same hours to several targets', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { read, send, url } = await openRules(draft)
    const { martin, substitute, lea, classB } = draft
    const targetIds = [martin.id, substitute.id]
    assert.isNull(await send('hours', { kind: 'teacher', targetIds, hours: [HOURS] }))
    const other = { ...HOURS, weekday: 2, weeks: 'a', isRequired: false }
    assert.isNull(await send('hours', { kind: 'group', targetIds: [classB.id], hours: [other] }))
    const { unavailabilities, version } = await read()
    assert.lengthOf(unavailabilities, 3)
    assert.equal(version, 3)

    const pupil = { kind: 'teacher', targetIds: [martin.id, lea.id], hours: [HOURS] }
    assert.equal(await send('hours', pupil), 'E_TEACHER_REFUSED')
    const backwards = { kind: 'teacher', targetIds, hours: [{ ...HOURS, endMinute: 480 }] }
    assert.equal(await send('hours', backwards), 'E_INVALID_RULE')
    const stale = { version: 1, kind: 'teacher', targetIds, hours: [] }
    assert.equal(await codeOf(draft.browser, 'PUT', `${url}/hours`, stale), 'E_CHANGED_MEANWHILE')
    assert.isNull(await send('hours', { kind: 'teacher', targetIds: [martin.id], hours: [] }))
    const after = await read()
    assert.lengthOf(after.unavailabilities, 2)
  })

  test('change the places of a lesson', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { send } = await openRules(draft)
    await draft.split([HOUR])
    const [{ id }] = await draft.list()
    const targetIds = [draft.martin.id]
    await send('hours', { kind: 'teacher', targetIds, hours: [HOURS] })
    const [monday, next] = await dataOf(draft.browser, 'GET', `/api/lessons/${id}/places`)
    assert.equal(monday.state, 'impossible')
    assert.containsSubset(monday.issues[0], { code: 'unavailable', targetId: draft.martin.id })
    assert.equal(next.state, 'free')
  })

  test('keep the limits of the school apart from the exceptions', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { read, send } = await openRules(draft)
    const limit = { kind: 'day_minutes', value: 360, isRequired: true }
    const lifted = { ...limit, value: null }
    const school = { audience: 'class', targetIds: [] }
    const own = { audience: 'class', targetIds: [draft.classB.id, draft.classOfPaul.id] }
    assert.isNull(await send('limits', { ...school, limits: [limit] }))
    assert.isNull(await send('limits', { ...own, limits: [lifted] }))
    const before = await read()
    assert.lengthOf(before.limits, 3)
    assert.isNull(await send('limits', { ...school, limits: [] }))
    const { limits } = await read()
    assert.lengthOf(limits, 2)
    assert.equal(await send('limits', { ...school, limits: [lifted] }), 'E_INVALID_RULE')
    assert.equal(await send('limits', { ...own, limits: [limit, limit] }), 'VALIDATION_ERROR')
    const unknown = { audience: 'class', targetIds: [draft.id], limits: [limit] }
    assert.equal(await send('limits', unknown), 'E_REFERENCE_NOT_FOUND')
  })

  test('are kept for subjects, lunch and travels', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { read, send } = await openRules(draft)
    const maths = await findSubject('Mathématiques')
    const sport = await findSubject('EPS')
    const limit = { subjectId: maths.id, groupId: null, dayLessons: 1, dayMinutes: null }
    const gap = { subjectId: sport.id, otherSubjectId: maths.id, kind: 'day', isRequired: false }
    const subjects = { limits: [{ ...limit, isRequired: true }], gaps: [gap] }
    assert.isNull(await send('subjects', subjects))
    const twice = { ...subjects, gaps: [gap, gap] }
    assert.equal(await send('subjects', twice), 'E_INVALID_RULE')

    const [north, south] = await Site.createMany([{ name: 'Nord' }, { name: 'Sud' }])
    const lunch = { startMinute: 690, endMinute: 840, freeMinutes: 45, isRequired: true }
    const travel = { siteId: north.id, otherSiteId: south.id, minutes: 15 }
    assert.isNull(await send('places', { lunch, travels: [travel] }))
    const back = { siteId: south.id, otherSiteId: north.id, minutes: 20 }
    assert.equal(await send('places', { lunch, travels: [travel, back] }), 'E_INVALID_RULE')
    const long = { ...lunch, freeMinutes: 151 }
    assert.equal(await send('places', { lunch: long, travels: [] }), 'E_INVALID_RULE')
    const rules = await read()
    assert.deepEqual(rules.lunch, lunch)
    assert.deepEqual(rules.gaps, [gap])
    assert.lengthOf(rules.travels, 1)
    assert.lengthOf(rules.subjectLimits, 1)
  })

  test('leave with what they are about, and stay once the year is over', async ({
    client,
    assert,
  }) => {
    const draft = await createDraft(client)
    const { read, send } = await openRules(draft)
    const site = await Site.create({ name: 'Principal' })
    const room = await Room.create({ siteId: site.id, name: 'B204' })
    const rule = { kind: 'room', targetIds: [room.id], hours: [HOURS] }
    assert.isNull(await send('hours', rule))
    await room.delete()
    const { unavailabilities } = await read()
    assert.isEmpty(unavailabilities)
    await SchoolYear.query().update({ endsOn: '2026-09-30' })
    assert.equal(await send('places', { lunch: null, travels: [] }), 'E_YEAR_OVER')
  })
  test('are taken from another year, without replacing any', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { browser, martin, substitute, classB, yearId: fromId } = draft
    const { send } = await openRules(draft)
    const maths = await findSubject('Mathématiques')
    const sport = await findSubject('EPS')
    const site = await Site.create({ name: 'Principal' })
    const room = await Room.create({ siteId: site.id, name: 'B204' })
    const closed = await Room.create({ siteId: site.id, name: 'B205', isActive: false })
    const limit = { kind: 'day_minutes', value: 360, isRequired: true }
    const lunch = { startMinute: 690, endMinute: 840, freeMinutes: 45, isRequired: true }
    const teachers = [martin.id, substitute.id]
    await send('hours', { kind: 'teacher', targetIds: teachers, hours: [HOURS] })
    await send('hours', { kind: 'group', targetIds: [classB.id], hours: [HOURS] })
    await send('hours', { kind: 'room', targetIds: [room.id, closed.id], hours: [HOURS] })
    await send('limits', { audience: 'teacher', targetIds: [], limits: [limit] })
    await send('limits', { audience: 'teacher', targetIds: [martin.id], limits: [limit] })
    await send('limits', { audience: 'class', targetIds: [classB.id], limits: [limit] })
    const perDay = { dayLessons: 1, dayMinutes: null, isRequired: true }
    await send('subjects', {
      limits: [
        { subjectId: maths.id, groupId: null, ...perDay },
        { subjectId: maths.id, groupId: classB.id, ...perDay },
      ],
      gaps: [{ subjectId: sport.id, otherSubjectId: maths.id, kind: 'day', isRequired: false }],
    })
    await send('places', { lunch, travels: [] })

    const next = await createNextYear()
    const year = `/api/years/${next.id}`
    await dataOf(browser, 'POST', `${year}/copy`, { fromId, withCourses: true })
    const after = await openRules({ ...draft, year })
    const own = { ...lunch, freeMinutes: 60 }
    await after.send('places', { lunch: own, travels: [] })

    const copy = async () => {
      const { version } = await after.read()
      return dataOf(browser, 'POST', `${after.url}/copy`, { version, fromId })
    }
    const first = await copy()
    assert.deepEqual(first, { version: 3, copied: 7, teachersLeft: 2 })
    const taken = await after.read()
    const nextB = await Group.findByOrFail({ schoolYearId: next.id, name: classB.name })
    assert.sameMembers(
      taken.unavailabilities.map(({ groupId, roomId }: any) => groupId ?? roomId),
      [nextB.id, room.id]
    )
    assert.sameMembers(
      taken.limits.map(({ groupId }: any) => groupId),
      [null, nextB.id]
    )
    assert.sameMembers(
      taken.subjectLimits.map(({ groupId }: any) => groupId),
      [null, nextB.id]
    )
    assert.lengthOf(taken.gaps, 1)
    assert.deepEqual(taken.lunch, own)

    const course = await findCourse(nextB.id, 'Mathématiques')
    await Teaching.create({ courseId: course.id, teacherId: martin.id, startsOn: next.startsOn })
    const second = await copy()
    assert.deepEqual(second, { version: 4, copied: 2, teachersLeft: 1 })
    const third = await copy()
    assert.deepEqual(third, { version: 5, copied: 0, teachersLeft: 1 })
  })

  test('are not taken from the same year, nor from an unknown one', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const url = `${draft.year}/rules/copy`
    for (const fromId of [draft.yearId, draft.id]) {
      const refusal = await codeOf(draft.browser, 'POST', url, { version: 1, fromId })
      assert.equal(refusal, 'E_REFERENCE_NOT_FOUND')
    }
  })
  test('come with the names of the year', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { read, send } = await openRules(draft)
    const { martin, substitute, classB } = draft
    const { teachers, groups } = await read()
    const names = teachers.map(({ id, subjects, hasCourse }: any) => [id, subjects, hasCourse])
    assert.deepInclude(names, [martin.id, ['Mathématiques'], true])
    assert.deepInclude(groups, { id: classB.id, kind: 'class', name: classB.name })

    const targetIds = [substitute.id]
    await send('hours', { kind: 'teacher', targetIds, hours: [HOURS] })
    await Teaching.query().where('teacherId', substitute.id).delete()
    const after = await read()
    const gone = after.teachers.find(({ id }: any) => id === substitute.id)
    assert.containsSubset(gone, { lastName: substitute.lastName, subjects: [], hasCourse: false })
    const again = { kind: 'teacher', targetIds, hours: [HOURS] }
    assert.equal(await send('hours', again), 'E_TEACHER_REFUSED')
    assert.isNull(await send('hours', { ...again, hours: [] }))
    assert.isNull(await send('limits', { audience: 'teacher', targetIds, limits: [] }))
    const cleared = await read()
    assert.notInclude(
      cleared.teachers.map(({ id }: any) => id),
      substitute.id
    )
  })
})
