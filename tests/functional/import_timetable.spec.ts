import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Lesson from '#models/lesson'
import Room from '#models/room'
import Site from '#models/site'
import Timetable from '#models/timetable'
import { runJobs } from '#tests/helpers/jobs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createDraft } from '#tests/helpers/timetables'

const HEADER = 'Matière;Classe;Professeur;Jour;Heure;Durée;Semaine;Salle\n'

async function sendTimetable(client: ApiClient, lines: string) {
  const school = await createDraft(client)
  const { browser, yearId } = school
  const site = await Site.firstOrCreate({ name: 'Site principal' })
  const { id } = await dataOf(browser, 'POST', '/api/imports', { yearId })
  const url = `/api/imports/${id}`
  await browser.upload('POST', `${url}/files`, 'file', Buffer.from(HEADER + lines), 'edt.csv')
  await codeOf(browser, 'POST', `${url}/check`)
  await runJobs()
  const items = async (filters = '') => {
    const page = await dataOf(browser, 'GET', `${url}/items${filters}`)
    return page.items
  }
  const decide = async (key: string, choice: string) => {
    const code = await codeOf(browser, 'PUT', `${url}/decisions`, { decisions: [{ key, choice }] })
    await runJobs()
    return code
  }
  const apply = async () => {
    const { fingerprint } = await dataOf(browser, 'GET', url)
    const code = await codeOf(browser, 'POST', `${url}/apply`, { fingerprint })
    const errors = await runJobs()
    return code ?? errors[0]?.message ?? null
  }
  const read = () => dataOf(browser, 'GET', url)
  return { ...school, site, items, decide, apply, importOf: read }
}

const importedOf = (yearId: string) =>
  Timetable.query().where('schoolYearId', yearId).whereLike('name', 'Import du %').orderBy('name')

test.group('Import | timetable', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('writes a new draft, and touches no other', async ({ client, assert }) => {
    const lines =
      'Mathématiques;2de B;;Lundi;8h;2h;;C12\n' + 'Mathématiques;2de B;;Mardi;9h;;;C12\n'
    const school = await sendTimetable(client, lines)
    const { yearId, course, site, id, items, decide, apply, list, importOf, browser } = school
    const [doubt] = await items('?action=doubt')
    assert.equal(await apply(), 'E_DOUBTS_LEFT')
    assert.equal(await decide(doubt.key, site.id), 'E_DECISION_UNKNOWN')
    assert.isNull(await decide(doubt.key, 'new'))
    assert.isNull(await apply())

    const [draft, ...others] = await importedOf(yearId)
    assert.isEmpty(others)
    assert.deepEqual([draft.name, draft.state], ['Import du 01/10/2026', 'draft'])
    assert.notEqual(draft.id, id)
    assert.isEmpty(await list())
    const room = await Room.findByOrFail('name', 'C12')
    const lessons = await Lesson.query()
      .where('timetableId', draft.id)
      .preload('rooms')
      .orderBy('weekday')
    assert.deepEqual(
      lessons.map((one) => [one.courseId, one.weekday, one.startMinute, one.endMinute]),
      [
        [course.id, 1, 480, 595],
        [course.id, 2, 540, 595],
      ]
    )
    assert.deepEqual(
      lessons.map((one) => [one.slotCount, one.countedMinutes, one.weeks, one.originId === one.id]),
      [
        [2, 120, 'all', true],
        [1, 60, 'all', true],
      ]
    )
    assert.isTrue(lessons.every(({ rooms }) => rooms[0].id === room.id))
    const applied = await importOf()
    assert.equal(applied.timetableId, draft.id)
    assert.isNull(await codeOf(browser, 'DELETE', `/api/timetables/${draft.id}`))
    const kept = await importOf()
    assert.isNull(kept.timetableId)
  })

  test('creates the course that was missing', async ({ client, assert }) => {
    const { yearId, items, apply } = await sendTimetable(client, 'Grec ancien;2de B;;Lundi;8h;;;\n')
    const added = await items('?action=add')
    assert.sameMembers(
      added.map(({ subject }: { subject: string }) => subject),
      ['subject', 'course', 'timetable', 'lesson']
    )
    assert.isNull(await apply())
    const [draft] = await importedOf(yearId)
    const lesson = await Lesson.query()
      .where('timetableId', draft.id)
      .preload('course', (course) => course.preload('subject'))
      .firstOrFail()
    assert.equal(lesson.course.subject.name, 'Grec ancien')
  })

  test('keeps the teachers of a lesson apart from those of its course', async ({
    client,
    assert,
  }) => {
    const { yearId, items, decide, apply } = await sendTimetable(
      client,
      'Mathématiques;2de B;M. Inconnu;Lundi;8h;;;\n'
    )
    const [doubt] = await items('?action=doubt')
    assert.equal(await decide(doubt.key, 'new'), 'E_DECISION_UNKNOWN')
    assert.isNull(await decide(doubt.key, 'skip'))
    assert.isNull(await apply())
    const [draft] = await importedOf(yearId)
    const lesson = await Lesson.query()
      .where('timetableId', draft.id)
      .preload('teachers')
      .firstOrFail()
    assert.isTrue(lesson.hasOwnTeachers)
    assert.isEmpty(lesson.teachers)
  })

  test('gives another name to a second draft of the same day', async ({ client, assert }) => {
    const { yearId, apply } = await sendTimetable(client, 'Mathématiques;2de B;;Lundi;8h;;;\n')
    const dates = { startsOn: '2026-09-01', endsOn: '2027-07-05' }
    await Timetable.create({
      schoolYearId: yearId,
      name: 'IMPORT du 01/10/2026',
      state: 'draft',
      ...dates,
    })
    assert.isNull(await apply())
    const drafts = await importedOf(yearId)
    assert.include(
      drafts.map(({ name }) => name),
      'Import du 01/10/2026 (2)'
    )
  })

  test('needs weeks A and B in the year', async ({ client, assert }) => {
    const { items } = await sendTimetable(client, 'Mathématiques;2de B;;Lundi;8h;;A;\n')
    const [line] = await items('?action=error')
    assert.equal(line.reason, 'WEEKS_NOT_USED')
  })
})
