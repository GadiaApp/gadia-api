import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import ConflictAgreement from '#models/conflict_agreement'
import Occurrence from '#models/occurrence'
import Teaching from '#models/teaching'
import Timetable from '#models/timetable'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createDraft, HOUR, publishDraft, SLOTS } from '#tests/helpers/timetables'

const listDays = async () => {
  const rows = await Occurrence.query().orderBy('heldOn').orderBy('startMinute')
  return rows.map(({ heldOn }) => heldOn)
}

/**
 * A lesson of an hour on Mondays at eight, published on 1 October 2026
 */
async function publishMondays(...[client]: Parameters<typeof createDraft>) {
  const draft = await createDraft(client)
  await draft.split([HOUR])
  const [{ id: lessonId }] = await draft.list()
  const place = { id: lessonId, weekday: 1, startMinute: 480 }
  const code = await publishDraft(draft.browser, draft.id, [place])
  const copy = async (name: string, dates = {}) => {
    const body = { name, fromId: draft.id, ...dates }
    const { id } = await dataOf(draft.browser, 'POST', `${draft.year}/timetables`, body)
    const { lessons } = await draft.read(id)
    return { id: id as string, lessonId: lessons[0].id as string }
  }
  return { ...draft, lessonId, code, copy }
}

test.group('Publication', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('creates the lessons to come, from the first one that has not begun', async ({
    client,
    assert,
  }) => {
    const { code, id, manager, martin, classB, lessonId } = await publishMondays(client)
    assert.isNull(code)
    const days = await listDays()
    assert.equal(days[0], '2026-10-05')
    assert.equal(days.at(-1), '2027-08-30')
    const first = await Occurrence.query().preload('teachers').preload('groups').firstOrFail()
    assert.containsSubset(first.$attributes, { lessonId, startMinute: 480, isCancelled: false })
    assert.deepEqual(
      [first.teachers.map((one) => one.id), first.groups.map((one) => one.id)],
      [[martin.id], [classB.id]]
    )
    const timetable = await Timetable.findOrFail(id)
    assert.equal(timetable.publishedBy, manager.id)
    assert.equal(timetable.state, 'published')
  })

  test('confirms only what was read', async ({ client, assert }) => {
    const { browser, url, split, list } = await createDraft(client)
    await split([{ ...HOUR, count: 2 }])
    const report = await dataOf(browser, 'GET', `${url}/publication`)
    assert.lengthOf(report.unplacedIds, 2)
    assert.containsSubset(report, { startsOn: '2026-09-01', replaced: [], lostChanges: [] })
    const [{ id }] = await list()
    const moves = [{ id, version: 1, place: { weekday: 1, startMinute: 480 } }]
    await dataOf(browser, 'POST', `${url}/moves`, { moves })
    const { digest } = report
    const code = await codeOf(browser, 'POST', `${url}/publication`, { digest })
    assert.equal(code, 'E_CHANGED_MEANWHILE')
    assert.isEmpty(await listDays())
  })

  test('refuses a conflict until somebody accepts it', async ({ client, assert }) => {
    const { browser, id, url, split, list, manager } = await createDraft(client)
    await split([{ ...HOUR, count: 2 }])
    const lessons = await list()
    const places = lessons.map((lesson: any) => ({ id: lesson.id, weekday: 1, startMinute: 480 }))
    assert.equal(await publishDraft(browser, id, places), 'E_CONFLICTS_LEFT')

    const read = () => dataOf(browser, 'GET', `${url}/publication`)
    const { issues } = await read()
    const conflicts = issues.map(({ code, targetId, lessonIds }: any) => ({
      code,
      targetId,
      lessonIds,
    }))
    const accept = (body: object[]) =>
      codeOf(browser, 'POST', `${url}/agreements`, { conflicts: body })
    const invented = { ...conflicts[0], code: 'room_busy' }
    assert.equal(await accept([invented]), 'E_REFERENCE_NOT_FOUND')
    assert.isNull(await accept(conflicts))
    assert.isNull(await accept(conflicts))
    const after = await read()
    assert.isTrue(
      after.issues.every(({ agreement }: any) => agreement.acceptedBy.id === manager.id)
    )
    const [{ agreement }] = after.issues
    assert.isNull(await codeOf(browser, 'DELETE', `/api/conflict-agreements/${agreement.id}`))
    assert.equal(await publishDraft(browser, id), 'E_CONFLICTS_LEFT')
    assert.isNull(await accept(conflicts))

    const back = [{ ...places[0], weekday: 2 }]
    const away = await publishDraft(browser, id, back)
    assert.isNull(away)
    assert.isNull(await ConflictAgreement.first())
  })

  test('replaces the former version from today, and leaves the past', async ({
    client,
    assert,
  }) => {
    const { browser, id, copy } = await publishMondays(client)
    const before = await Occurrence.query().orderBy('heldOn')
    await Occurrence.query()
      .where('id', before[0].id)
      .update({ planned_on: '2026-09-28', held_on: '2026-09-28' })
    const next = await copy('Octobre')
    const place = { id: next.lessonId, weekday: 1, startMinute: 810 }
    assert.isNull(await publishDraft(browser, next.id, [place]))
    const [past, first] = await Occurrence.query().orderBy('heldOn')
    assert.containsSubset(past.$attributes, { startMinute: 480, timetableId: id })
    assert.containsSubset(first.$attributes, { startMinute: 810, heldOn: '2026-10-05' })
    const known = new Set(before.map((row) => row.id))
    const rows = await Occurrence.query().where('timetableId', next.id)
    assert.isTrue(rows.slice(1).some((row) => known.has(row.id)))
    const former = await Timetable.findOrFail(id)
    assert.containsSubset(former.$attributes, { state: 'published', endsOn: '2026-09-30' })
    const timetable = await Timetable.findOrFail(next.id)
    assert.equal(timetable.startsOn, '2026-10-01')
  })

  test('never leaves the end of the year without lessons', async ({ client, assert }) => {
    const { browser, copy } = await publishMondays(client)
    const short = await copy('Examens', { startsOn: '2027-01-04', endsOn: '2027-01-29' })
    const url = `/api/timetables/${short.id}/publication`
    assert.equal(await codeOf(browser, 'GET', url), 'E_LESSONS_AFTERWARDS')
    const past = await copy('Septembre', { endsOn: '2026-09-30' })
    const other = `/api/timetables/${past.id}/publication`
    assert.equal(await codeOf(browser, 'GET', other), 'E_TIMETABLE_OVER')
    const later = await copy('Janvier', { startsOn: '2027-01-04' })
    assert.isNull(await publishDraft(browser, later.id))
    const days = await listDays()
    assert.equal(new Set(days).size, days.length)
  })

  test('keeps a change made by hand, or asks about it', async ({ client, assert }) => {
    const { browser, copy, substitute } = await publishMondays(client)
    const [first, second] = await Occurrence.query().orderBy('heldOn')
    await first.merge({ hasOwnTeachers: true }).save()
    await first.related('teachers').sync([substitute.id])
    const same = await copy('Même heure')
    assert.isNull(await publishDraft(browser, same.id))
    const kept = await Occurrence.query().where('id', first.id).preload('teachers').firstOrFail()
    assert.deepEqual([kept.lessonId, kept.teachers[0].id], [same.lessonId, substitute.id])

    await second.merge({ isCancelled: true }).save()
    const other = await copy('Autre heure')
    const { lessons } = await dataOf(browser, 'GET', `/api/timetables/${other.id}/lessons`)
    const moves = [
      { id: other.lessonId, version: lessons[0].version, place: { weekday: 1, startMinute: 540 } },
    ]
    await dataOf(browser, 'POST', `/api/timetables/${other.id}/moves`, { moves })
    const { lostChanges, keptChanges } = await dataOf(
      browser,
      'GET',
      `/api/timetables/${other.id}/publication`
    )
    assert.sameMembers(
      lostChanges.map(({ occurrenceId }: any) => occurrenceId),
      [first.id, second.id]
    )
    assert.isEmpty(keptChanges)
    const again = await copy('Encore')
    const report = await dataOf(browser, 'GET', `/api/timetables/${again.id}/publication`)
    assert.sameMembers(
      report.keptChanges.map(({ occurrenceId }: any) => occurrenceId),
      [first.id, second.id]
    )
  })

  test('tells what changes for the school, and for how many people', async ({ client, assert }) => {
    const { browser, copy, read } = await publishMondays(client)
    const same = await copy('Pareil')
    const { differences: none } = await dataOf(
      browser,
      'GET',
      `/api/timetables/${same.id}/publication`
    )
    assert.deepEqual(none, { lessons: [], pupilCount: 0, teacherCount: 0 })

    const next = await copy('Mardi')
    const url = `/api/timetables/${next.id}`
    const { courses } = await read(next.id)
    const added = { courseIds: [courses[0].id], lessons: [HOUR] }
    await dataOf(browser, 'POST', `${url}/lessons`, added)
    const { lessons } = await dataOf(browser, 'GET', `${url}/lessons`)
    const moves = lessons.map(({ id, version }: any) => ({
      id,
      version,
      place: { weekday: id === next.lessonId ? 2 : 4, startMinute: 480 },
    }))
    await dataOf(browser, 'POST', `${url}/moves`, { moves })
    const { differences } = await dataOf(browser, 'GET', `${url}/publication`)
    assert.containsSubset(differences, { pupilCount: 2, teacherCount: 1 })
    assert.lengthOf(differences.lessons, 2)
    assert.containsSubset(differences.lessons, [
      { kind: 'moved', before: { weekday: 1, startMinute: 480 }, after: { weekday: 2 } },
      { kind: 'added', before: null, after: { weekday: 4 } },
    ])

    const { lessons: placed } = await dataOf(browser, 'GET', `${url}/lessons`)
    const { version } = placed.find(({ id }: any) => id === next.lessonId)
    const away = { moves: [{ id: next.lessonId, version, place: null }] }
    await dataOf(browser, 'POST', `${url}/moves`, away)
    const after = await dataOf(browser, 'GET', `${url}/publication`)
    assert.sameMembers(
      after.differences.lessons.map(({ kind }: any) => kind),
      ['removed', 'added']
    )
  })

  test('has nothing to compare the first time', async ({ client, assert }) => {
    const { browser, url, split } = await createDraft(client)
    await split([HOUR])
    const { differences } = await dataOf(browser, 'GET', `${url}/publication`)
    assert.isNull(differences)
  })

  test('signals a change that a new lesson makes impossible', async ({ client, assert }) => {
    const { browser, copy } = await publishMondays(client)
    const [first] = await Occurrence.query().orderBy('heldOn')
    const moved = { heldOn: '2026-10-06', startMinute: 480, endMinute: 535, isMoved: true }
    await first.merge(moved).save()
    const next = await copy('Deux heures')
    const { lessons, courses } = await dataOf(browser, 'GET', `/api/timetables/${next.id}/lessons`)
    const url = `/api/timetables/${next.id}`
    const added = { courseIds: [courses[0].id], lessons: [HOUR] }
    await dataOf(browser, 'POST', `${url}/lessons`, added)
    const { lessons: all } = await dataOf(browser, 'GET', `${url}/lessons`)
    const fresh = all.find(({ id }: any) => id !== lessons[0].id)
    const moves = [{ id: fresh.id, version: 1, place: { weekday: 2, startMinute: 480 } }]
    await dataOf(browser, 'POST', `${url}/moves`, { moves })
    const { troubledChanges } = await dataOf(browser, 'GET', `${url}/publication`)
    assert.lengthOf(troubledChanges, 1)
    assert.containsSubset(troubledChanges[0], { occurrenceId: first.id, isMoved: true })
    assert.sameMembers(troubledChanges[0].codes, ['teacher_busy', 'pupils_busy'])
  })

  test('needs the weeks A and B when a lesson uses them', async ({ client, assert }) => {
    const { browser, year, id, url, split, list } = await createDraft(client)
    await split([{ ...HOUR, weeks: 'a' }])
    const [lesson] = await list()
    const moves = [{ id: lesson.id, version: 1, place: { weekday: 1, startMinute: 480 } }]
    await dataOf(browser, 'POST', `${url}/moves`, { moves })
    assert.equal(await codeOf(browser, 'GET', `${url}/publication`), 'E_WEEKS_MISSING')
    const proposed = await dataOf(browser, 'GET', `${year}/week-proposal`)
    const weeks = proposed
      .filter(({ kind }: any) => kind)
      .map(({ monday, kind }: any) => ({ monday, kind }))
    await dataOf(browser, 'PUT', `${year}/weeks`, { version: 1, weeks })
    assert.isNull(await publishDraft(browser, id))
    const days = await listDays()
    assert.isBelow(days.length, 26)
    const opposite = weeks.map(({ monday, kind }: any) => ({
      monday,
      kind: kind === 'a' ? 'b' : 'a',
    }))
    const [before] = await listDays()
    await dataOf(browser, 'PUT', `${year}/weeks`, { version: 2, weeks: opposite })
    const [after] = await listDays()
    assert.notEqual(after, before)
  })
})

test.group('Published lessons', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('follow the holidays', async ({ client, assert }) => {
    const { browser, year } = await publishMondays(client)
    const [, , third] = await Occurrence.query().orderBy('heldOn')
    assert.equal(third.heldOn, '2026-10-19')
    await third.merge({ hasOwnRooms: true }).save()
    const holidays = {
      name: 'Toussaint',
      kind: 'holidays',
      startsOn: '2026-10-17',
      endsOn: '2026-11-01',
    }
    const { id } = await dataOf(browser, 'POST', `${year}/closures`, holidays)
    assert.notInclude(await listDays(), '2026-10-26')
    await third.refresh()
    assert.isTrue(third.isCancelled)
    assert.isNull(await codeOf(browser, 'DELETE', `/api/closures/${id}`))
    assert.include(await listDays(), '2026-10-26')
  })

  test('follow those who teach the course', async ({ client, assert }) => {
    const { browser, course, martin, substitute } = await publishMondays(client)
    const teachersOn = async (day: string) => {
      const row = await Occurrence.query().where('heldOn', day).preload('teachers').firstOrFail()
      return row.teachers.map(({ id }) => id)
    }
    assert.deepEqual(await teachersOn('2026-10-12'), [martin.id])
    const read = await dataOf(browser, 'GET', `/api/courses/${course.id}`)
    const [teaching] = read.teachers
    const body = {
      version: read.version,
      subjectId: course.subjectId,
      weeklyMinutes: 240,
      groupIds: read.groups.map(({ id }: any) => id),
      teachers: [
        { id: teaching.id, teacherId: martin.id, endsOn: '2026-10-11' },
        { teacherId: substitute.id, startsOn: '2026-10-12' },
      ],
    }
    await dataOf(browser, 'PUT', `/api/courses/${course.id}`, body)
    const teachings = await Teaching.all()
    assert.deepEqual(await teachersOn('2026-10-05'), [martin.id])
    assert.deepEqual(await teachersOn('2026-10-12'), [substitute.id])
    assert.isAbove(teachings.length, 1)
  })

  test('keep their hours when those of the days change', async ({ client, assert }) => {
    const { browser, year, copy, read } = await publishMondays(client)
    const slots = SLOTS.map((slot) =>
      slot.startMinute === 480 ? { ...slot, startMinute: 485 } : slot
    )
    const answer = await dataOf(browser, 'PUT', `${year}/slots`, { version: 2, slots })
    assert.deepEqual(answer, { unplaced: 0 })
    const [first] = await Occurrence.query().orderBy('heldOn')
    assert.equal(first.startMinute, 480)
    const { id } = await copy('Nouveaux horaires')
    const { lessons } = await read(id)
    assert.isNull(lessons[0].weekday)
  })
})
