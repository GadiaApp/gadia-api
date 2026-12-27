import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Enrolment from '#models/enrolment'
import Occurrence from '#models/occurrence'
import SchoolYear from '#models/school_year'
import Site from '#models/site'
import Subject from '#models/subject'
import { findCourse } from '#tests/helpers/courses'
import { signInStaff } from '#tests/helpers/family'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'
import { createDraft, createNextYear, HOUR, publishDraft, SLOTS } from '#tests/helpers/timetables'

/**
 * Maths of 2de B on Mondays, and sport of 1re A on Tuesdays
 */
async function createTwoLessons(...[client]: Parameters<typeof createDraft>) {
  const draft = await createDraft(client)
  const sport = await findCourse(draft.classOfPaul.id, 'EPS')
  await draft.split([HOUR], [draft.course.id, sport.id])
  const lessons = await draft.list()
  const idOf = (courseId: string): string =>
    lessons.find((lesson: any) => lesson.courseId === courseId).id
  const places = [
    { id: idOf(draft.course.id), weekday: 1, startMinute: 480 },
    { id: idOf(sport.id), weekday: 2, startMinute: 480 },
  ]
  return { ...draft, sport, places }
}

test.group('Timetable safety', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('a change of class only shows to those who follow the whole school', async ({
    client,
    assert,
  }) => {
    const { browser, id, places, lea, marc, martin, classB, classOfPaul } =
      await createTwoLessons(client)
    await publishDraft(browser, id, places)
    await Enrolment.query()
      .where({ pupilId: lea.id, groupId: classB.id })
      .update({ endsOn: '2026-10-31' })
    const next = { pupilId: lea.id, groupId: classOfPaul.id, kind: 'class' as const }
    await Enrolment.create({ ...next, startsOn: '2026-11-01' })
    const supervisor = await signInStaff(client, 'supervisor')
    const life = await signInStaff(client, 'school_life')
    const url = `/api/pupils/${lea.id}/schedule?from=2026-11-09&to=2026-11-15`
    const subjectsFor = async (reader: typeof browser) => {
      const { lessons } = await dataOf(reader, 'GET', url)
      return lessons.map(({ subject }: any) => subject.name)
    }
    const teacher = await signInAs(client, martin.id)
    const child = await signInAs(client, lea.id)
    const father = await signInAs(client, marc.id)
    for (const reader of [child, father, life.browser, browser])
      assert.deepEqual(await subjectsFor(reader), ['EPS'])
    assert.deepEqual(await subjectsFor(supervisor.browser), ['Mathématiques'])
    assert.notInclude(await subjectsFor(teacher), 'Français')
  })

  test('new hours only touch the drafts of those who can build them', async ({
    client,
    assert,
  }) => {
    const { browser, year, url, id, places, list } = await createTwoLessons(client)
    const [{ version }] = await list()
    const moves = places.map(({ id: lessonId, ...place }) => ({ id: lessonId, version, place }))
    await dataOf(browser, 'POST', `${url}/moves`, { moves })
    const admin = await signInStaff(client, 'admin')
    const slots = SLOTS.filter(({ weekday }) => weekday !== 1)
    const body = { version: 2, slots, acceptsUnplaced: true }
    assert.equal(
      await codeOf(admin.browser, 'PUT', `${year}/slots`, body),
      'E_HOURS_USED_BY_LESSONS'
    )
    assert.deepEqual(await dataOf(browser, 'PUT', `${year}/slots`, body), { unplaced: 1 })
    const lines = await listAccesses()
    const touched = lines.filter(({ targetKind }) => targetKind === 'timetable').at(-1)
    assert.containsSubset(touched, { targetId: id, action: 'timetable.build' })
  })

  test('a lesson that has moved since the check has to be read again', async ({
    client,
    assert,
  }) => {
    const { browser, url, places, list } = await createTwoLessons(client)
    const move = async (weekday: number) => {
      const lessons = await list()
      const { id, startMinute } = places[0]
      const { version } = lessons.find((lesson: any) => lesson.id === id)
      const moves = [{ id, version, place: { weekday, startMinute } }]
      await dataOf(browser, 'POST', `${url}/moves`, { moves })
    }
    await move(1)
    const { digest } = await dataOf(browser, 'GET', `${url}/publication`)
    await move(3)
    const code = await codeOf(browser, 'POST', `${url}/publication`, { digest })
    assert.equal(code, 'E_CHANGED_MEANWHILE')
  })

  test('a lesson of the past keeps its subject', async ({ client, assert }) => {
    const { browser, id, places, course } = await createTwoLessons(client)
    await publishDraft(browser, id, places)
    const past = { heldOn: '2026-09-07', plannedOn: '2026-09-07' }
    const first = await Occurrence.query().where('courseId', course.id).firstOrFail()
    await first.merge(past).save()
    const other = await Subject.query().whereNot('id', course.subjectId).firstOrFail()
    const data = await dataOf(browser, 'GET', `/api/courses/${course.id}`)
    const body = {
      version: data.version,
      subjectId: other.id,
      weeklyMinutes: data.weeklyMinutes,
      groupIds: data.groups.map((one: any) => one.id),
      teachers: data.teachers.map(({ id: teachingId, teacher, startsOn, endsOn }: any) => ({
        id: teachingId,
        teacherId: teacher.id,
        startsOn,
        endsOn,
      })),
    }
    assert.isNull(await codeOf(browser, 'PUT', `/api/courses/${course.id}`, body))
    const lessons = await Occurrence.query().where('courseId', course.id).orderBy('heldOn')
    assert.equal(lessons[0].subjectId, course.subjectId)
    assert.equal(lessons[1].subjectId, other.id)
  })

  test('an agreement falls when the course has other groups', async ({ client, assert }) => {
    const { browser, url, course, classB, classOfPaul, split, list } = await createDraft(client)
    await split([{ ...HOUR, count: 2 }])
    const lessons = await list()
    const place = { weekday: 1, startMinute: 480 }
    const moves = lessons.map(({ id, version }: any) => ({ id, version, place }))
    await dataOf(browser, 'POST', `${url}/moves`, { moves })
    const check = () => dataOf(browser, 'GET', `${url}/publication`)
    const before = await check()
    const conflicts = before.issues
      .filter(({ level }: any) => level === 'conflict')
      .map(({ code, targetId, lessonIds }: any) => ({ code, targetId, lessonIds }))
    await dataOf(browser, 'POST', `${url}/agreements`, { conflicts })
    const found = await dataOf(browser, 'GET', `/api/courses/${course.id}`)
    const change = (version: number, groupIds: string[], weeklyMinutes = 240) =>
      codeOf(browser, 'PUT', `/api/courses/${course.id}`, {
        version,
        subjectId: course.subjectId,
        weeklyMinutes,
        groupIds,
        teachers: found.teachers.map(({ id, teacher, startsOn, endsOn }: any) => ({
          id,
          teacherId: teacher.id,
          startsOn,
          endsOn,
        })),
      })
    const isAccepted = async () => {
      const { issues } = await check()
      return issues.every(({ level, agreement }: any) => level !== 'conflict' || agreement)
    }
    assert.isNull(await change(found.version, [classB.id], 180))
    assert.isTrue(await isAccepted())
    assert.isNull(await change(found.version + 1, [classB.id, classOfPaul.id], 180))
    assert.isFalse(await isAccepted())
  })

  test('a timetable has a limited number of lessons', async ({ client, assert }) => {
    const { split } = await createDraft(client)
    const many = Array.from({ length: 10 }, () => ({ ...HOUR, count: 10 }))
    const codes: (string | null)[] = []
    for (let index = 0; index < 51; index++) codes.push(await split(many))
    assert.isTrue(codes.slice(0, 50).every((code) => code === null))
    assert.equal(codes[50], 'E_TOO_MANY_LESSONS')
  })

  test('the log names a timetable, and the list says who published it', async ({
    client,
    assert,
  }) => {
    const { browser, id, places, year, manager } = await createTwoLessons(client)
    await publishDraft(browser, id, places)
    const admin = await signInStaff(client, 'admin')
    const { accesses } = await dataOf(admin.browser, 'GET', '/api/logs/accesses')
    const line = accesses.find(({ targetKind }: any) => targetKind === 'timetable')
    assert.containsSubset(line, { targetTimetable: 'Rentrée', targetPerson: null })
    const [timetable] = await dataOf(browser, 'GET', `${year}/timetables`)
    assert.equal(timetable.publishedBy.id, manager.id)
    assert.isString(timetable.publishedAt)
  })

  test('travels saved from another year have to be read again', async ({ client, assert }) => {
    const { browser, year, yearId } = await createDraft(client)
    const next = await createNextYear()
    const [one, other] = await Site.createMany([{ name: 'Nord' }, { name: 'Sud' }])
    const { version } = await dataOf(browser, 'GET', `${year}/rules`)
    const travels = [{ siteId: one.id, otherSiteId: other.id, minutes: 10 }]
    const save = (id: string, from: number, sent: object[]) =>
      codeOf(browser, 'PUT', `/api/years/${id}/rules/places`, {
        version: from,
        lunch: null,
        travels: sent,
      })
    assert.isNull(await save(next.id, 1, travels))
    assert.equal(await save(yearId, version, []), 'E_CHANGED_MEANWHILE')
    const { rulesVersion } = await SchoolYear.findOrFail(yearId)
    assert.isNull(await save(yearId, rulesVersion, travels))
    const later = await SchoolYear.findOrFail(next.id)
    assert.equal(later.rulesVersion, 2)
  })
})
