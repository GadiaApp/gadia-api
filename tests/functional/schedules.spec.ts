import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Lesson from '#models/lesson'
import Occurrence from '#models/occurrence'
import Room from '#models/room'
import Site from '#models/site'
import { createTeaching, findCourse } from '#tests/helpers/courses'
import { addGuardian, signInStaff } from '#tests/helpers/family'
import { listAccesses } from '#tests/helpers/logs'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'
import { createDraft, HOUR, publishDraft } from '#tests/helpers/timetables'

const WEEK = 'from=2026-10-05&to=2026-10-11'

/**
 * Maths on Monday for 2de B, and sport on Tuesday for the class of Paul
 */
async function publishTwoClasses(...[client]: Parameters<typeof createDraft>) {
  const draft = await createDraft(client)
  const sport = await findCourse(draft.classOfPaul.id, 'EPS')
  await draft.split([HOUR], [draft.course.id, sport.id])
  const lessons = await draft.list()
  const find = (courseId: string) => lessons.find((lesson: any) => lesson.courseId === courseId).id
  await publishDraft(draft.browser, draft.id, [
    { id: find(draft.course.id), weekday: 1, startMinute: 480 },
    { id: find(sport.id), weekday: 2, startMinute: 480 },
  ])
  return { ...draft, sport }
}

const subjectsOf = ({ lessons }: any) => lessons.map(({ subject }: any) => subject.name)

test.group('Schedules', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('show a class, a teacher, a room and the school', async ({ client, assert }) => {
    const { classB, martin, classOfPaul } = await publishTwoClasses(client)
    const site = await Site.create({ name: 'Principal' })
    const room = await Room.create({ siteId: site.id, name: 'B204' })
    const first = await Occurrence.query().where('heldOn', '2026-10-05').firstOrFail()
    await first.related('rooms').attach([room.id])
    const browser = await signInAs(client, martin.id)
    const read = (path: string) => dataOf(browser, 'GET', `/api/${path}?${WEEK}`)
    const own = await read(`groups/${classB.id}/schedule`)
    assert.lengthOf(own.lessons, 1)
    assert.containsSubset(own.lessons[0], {
      date: '2026-10-05',
      startMinute: 480,
      endMinute: 535,
      isCancelled: false,
      hasOtherTeachers: false,
      hasOtherRooms: false,
      planned: null,
      subject: { name: 'Mathématiques' },
      teachers: [{ id: martin.id }],
      rooms: [{ name: 'B204' }],
    })
    assert.deepEqual(subjectsOf(await read(`groups/${classOfPaul.id}/schedule`)), ['EPS'])
    assert.deepEqual(subjectsOf(await read(`teachers/${martin.id}/schedule`)), ['Mathématiques'])
    assert.deepEqual(subjectsOf(await read(`rooms/${room.id}/schedule`)), ['Mathématiques'])
    assert.deepEqual(subjectsOf(await read('schedules')), ['Mathématiques', 'EPS'])
  })

  test('show to a pupil the groups of each day', async ({ client, assert }) => {
    const { lea, classB, classOfPaul } = await publishTwoClasses(client)
    const browser = await signInAs(client, lea.id)
    const read = () => dataOf(browser, 'GET', `/api/pupils/${lea.id}/schedule?${WEEK}`)
    assert.deepEqual(subjectsOf(await read()), ['Mathématiques'])
    await Enrolment.query()
      .where({ pupilId: lea.id, groupId: classB.id })
      .update({ endsOn: '2026-10-05' })
    const next = { pupilId: lea.id, groupId: classOfPaul.id, kind: 'class' as const }
    await Enrolment.create({ ...next, startsOn: '2026-10-06' })
    assert.deepEqual(subjectsOf(await read()), ['Mathématiques', 'EPS'])
  })

  test('add to a class the groups of its pupils', async ({ client, assert }) => {
    const { browser, classB, lea, yearId, sport } = await publishTwoClasses(client)
    const choir = await Group.create({ schoolYearId: yearId, kind: 'group', name: 'Chorale' })
    const [lesson] = await Occurrence.query().where('courseId', sport.id).orderBy('heldOn')
    await lesson.related('groups').sync({ [choir.id]: { school_year_id: yearId } })
    const read = () => dataOf(browser, 'GET', `/api/groups/${classB.id}/schedule?${WEEK}`)
    const before = await read()
    assert.lengthOf(before.lessons, 1)
    const link = { pupilId: lea.id, groupId: choir.id, kind: 'group' as const }
    const enrolment = await Enrolment.create({ ...link, startsOn: '2026-09-01' })
    const after = await read()
    assert.lengthOf(after.lessons, 2)
    const { groups, teachers } = await dataOf(browser, 'GET', '/api/schedules/choices')
    assert.deepEqual(groups.find(({ id }: any) => id === choir.id).classIds, [classB.id])
    assert.notInclude(JSON.stringify([groups, teachers]), lea.id)
    await enrolment.merge({ endsOn: '2026-09-02' }).save()
    const left = await read()
    assert.lengthOf(left.lessons, 1)
  })

  test('give the usual week, whatever changes on a day', async ({ client, assert }) => {
    const { browser, classB, lea, paul, martin, sport } = await publishTwoClasses(client)
    await Occurrence.query().where('heldOn', '2026-10-05').update({ isCancelled: true })
    const read = (path: string, from = browser) => dataOf(from, 'GET', `/api/${path}/typical-week`)
    const own = await read(`groups/${classB.id}`)
    assert.isNotNull(own.period)
    assert.isNotEmpty(own.slots)
    assert.lengthOf(own.lessons, 1)
    assert.containsSubset(own.lessons[0], {
      weekday: 1,
      startMinute: 480,
      week: null,
      subject: { name: 'Mathématiques' },
      teachers: [{ id: martin.id }],
    })
    const teacher = await read(`teachers/${martin.id}`)
    assert.deepEqual(subjectsOf(teacher), ['Mathématiques'])

    const family = await signInAs(client, lea.id)
    assert.deepEqual(subjectsOf(await read(`pupils/${lea.id}`, family)), ['Mathématiques'])
    const code = await codeOf(family, 'GET', `/api/pupils/${paul.id}/typical-week`)
    assert.equal(code, 'E_PUPIL_NOT_FOUND')
    assert.equal(
      await codeOf(family, 'GET', `/api/groups/${classB.id}/typical-week`),
      'E_RIGHT_MISSING'
    )

    const site = await Site.create({ name: 'Principal' })
    const room = await Room.create({ siteId: site.id, name: 'B204' })
    const lesson = await Lesson.query().where('courseId', sport.id).firstOrFail()
    await lesson.related('rooms').attach([room.id])
    assert.deepEqual(subjectsOf(await read(`rooms/${room.id}`)), ['EPS'])
  })

  test('keep the usual week of the evening for the next morning', async ({ client, assert }) => {
    const { lea, browser } = await publishTwoClasses(client)
    await Occurrence.query().update({ shownAt: DateTime.now().plus({ hours: 5 }).toJSDate() })
    const url = `/api/pupils/${lea.id}/typical-week`
    const family = await signInAs(client, lea.id)
    assert.deepEqual(await dataOf(family, 'GET', url), { period: null, slots: [], lessons: [] })
    const { period } = await dataOf(browser, 'GET', url)
    assert.isNotNull(period)
  })

  test('are open to those who follow the pupil only', async ({ client, assert }) => {
    const { lea, paul, marc, remi, martin } = await publishTwoClasses(client)
    const stranger = await createPerson('Someone')
    const cut = await createPerson('Cut')
    await addGuardian(cut, lea, 'none')
    const { groupId } = await Enrolment.findByOrFail('pupilId', paul.id)
    await createTeaching({
      teacherId: stranger.id,
      groupId,
      subject: 'Anglais',
      startsOn: '2026-09-01',
    })
    const url = `/api/pupils/${lea.id}/schedule?${WEEK}`
    for (const { id } of [lea, marc, martin]) {
      const browser = await signInAs(client, id)
      assert.isNull(await codeOf(browser, 'GET', url))
    }
    for (const { id } of [paul, remi, stranger]) {
      const browser = await signInAs(client, id)
      assert.equal(await codeOf(browser, 'GET', url), 'E_PUPIL_NOT_FOUND')
    }
    const without = await signInAs(client, cut.id)
    assert.equal(await codeOf(without, 'GET', url), 'E_RIGHT_MISSING')
    const admin = await signInStaff(client, 'admin')
    assert.equal(await codeOf(admin.browser, 'GET', url), 'E_RIGHT_MISSING')
    const lines = await listAccesses()
    const read = lines.filter(({ action }) => action === 'pupil.timetable')
    assert.sameMembers(
      read.filter(({ isRefused }) => !isRefused).map(({ personId }) => personId),
      [marc.id, martin.id]
    )
  })

  test('never show a class, a teacher or a room to families', async ({ client, assert }) => {
    const { lea, marc, classB, martin } = await publishTwoClasses(client)
    const paths = [
      `/api/groups/${classB.id}/schedule`,
      `/api/teachers/${martin.id}/schedule`,
      '/api/schedules',
      '/api/schedules/choices',
    ]
    for (const { id } of [lea, marc]) {
      const browser = await signInAs(client, id)
      for (const path of paths)
        assert.equal(await codeOf(browser, 'GET', `${path}?${WEEK}`), 'E_RIGHT_MISSING', path)
    }
  })

  test('list those of a person: their own and those of their children', async ({
    client,
    assert,
  }) => {
    const { lea, paul, marc, martin, remi } = await publishTwoClasses(client)
    const cut = await createPerson('Cut')
    await addGuardian(cut, lea, 'none')
    const read = async (id: string) => {
      const reader = await signInAs(client, id)
      const { schedules } = await dataOf(reader, 'GET', '/api/schedules/mine')
      return schedules
    }
    assert.deepEqual(await read(lea.id), [
      { kind: 'pupil', id: lea.id, firstName: 'Léa', lastName: 'Martin', className: '2de B' },
    ])
    const family = await read(marc.id)
    assert.sameMembers(
      family.map(({ id }: any) => id),
      [lea.id, paul.id]
    )
    const both = await read(martin.id)
    assert.deepEqual(both[0], {
      kind: 'teacher',
      id: martin.id,
      firstName: 'Claire',
      lastName: 'Martin',
      className: null,
    })
    assert.lengthOf(both, 3)
    assert.lengthOf(await read(remi.id), 1)
    assert.isEmpty(await read(cut.id))
    const { browser } = await signInStaff(client, 'management')
    assert.deepEqual(await dataOf(browser, 'GET', '/api/schedules/mine'), { schedules: [] })
  })

  test('tell the week, its hours and the next lesson', async ({ client, assert }) => {
    const { browser, classB, year } = await publishTwoClasses(client)
    const { version } = await dataOf(browser, 'GET', `${year}/weeks`)
    const weeks = [{ monday: '2026-10-05', kind: 'b' }]
    await dataOf(browser, 'PUT', `${year}/weeks`, { version, weeks })
    const read = (days: string) =>
      dataOf(browser, 'GET', `/api/groups/${classB.id}/schedule?${days}`)
    const own = await read(WEEK)
    assert.isTrue(own.isPublished)
    assert.deepEqual(own.weeks, [{ monday: '2026-10-05', kind: 'b' }])
    assert.lengthOf(own.slots, 30)
    assert.deepEqual(own.slots[0], {
      weekday: 1,
      startMinute: 480,
      endMinute: 535,
      hasBreakAfter: false,
      hasRecessAfter: false,
    })
    assert.containsSubset(own.next, { date: '2026-10-12', subject: { name: 'Mathématiques' } })
    await Occurrence.query().where('heldOn', '2026-10-12').update({ isCancelled: true })
    const later = await read(WEEK)
    assert.equal(later.next.date, '2026-10-19')
    const last = await read('from=2027-08-20&to=2027-08-31')
    assert.isNull(last.next)
  })

  test('tell that nothing is published yet', async ({ client, assert }) => {
    const { browser, classB } = await createDraft(client)
    const own = await dataOf(browser, 'GET', `/api/groups/${classB.id}/schedule?${WEEK}`)
    assert.isFalse(own.isPublished)
    assert.isNull(own.next)
  })

  test('never show a draft', async ({ client, assert }) => {
    const { browser, split, list, classB, url } = await createDraft(client)
    await split([HOUR])
    const [{ id }] = await list()
    const moves = [{ id, version: 1, place: { weekday: 1, startMinute: 480 } }]
    await dataOf(browser, 'POST', `${url}/moves`, { moves })
    const { lessons } = await dataOf(browser, 'GET', `/api/groups/${classB.id}/schedule?${WEEK}`)
    assert.isEmpty(lessons)
  })

  test('are read a few days at a time', async ({ client, assert }) => {
    const { browser, classB } = await createDraft(client)
    const ask = (path: string, from: string, to: string) =>
      codeOf(browser, 'GET', `/api/${path}?from=${from}&to=${to}`)
    const own = `groups/${classB.id}/schedule`
    assert.isNull(await ask(own, '2026-10-01', '2026-11-11'))
    assert.equal(await ask(own, '2026-10-01', '2026-11-12'), 'VALIDATION_ERROR')
    assert.equal(await ask(own, '2026-10-02', '2026-10-01'), 'E_INVALID_PERIOD')
    assert.isNull(await ask('schedules', '2026-10-05', '2026-10-11'))
    assert.equal(await ask('schedules', '2026-10-05', '2026-10-12'), 'VALIDATION_ERROR')
  })
})
