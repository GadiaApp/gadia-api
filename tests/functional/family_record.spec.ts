import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import Account from '#models/account'
import DataAccess from '#models/data_access'
import Incident from '#models/incident'
import Measure from '#models/measure'
import NotebookEntry from '#models/notebook_entry'
import RecordSignature from '#models/record_signature'
import SupportPlan from '#models/support_plan'
import HeadTeacher from '#models/head_teacher'
import type Person from '#models/person'
import { purgeRecords } from '#services/pupil_record/record_purge'
import { warnOfRecords } from '#services/pupil_record/warn'
import type { TestBrowser } from '#tests/helpers/browser'
import { listJobs, runJobs } from '#tests/helpers/jobs'
import { openRecords, REASON } from '#tests/helpers/pupil_records'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { at } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'
import { useMail } from '#tests/helpers/smtp_server'

type Records = Awaited<ReturnType<typeof openRecords>>

const ENTRIES = '/api/notebook-entries'
const WORD = { kind: 'remark', text: 'Matériel oublié', needsSignature: true }

const giveEmail = (person: Person, recoveryEmail: string) =>
  Account.query()
    .where('personId', person.id)
    .update({ recoveryEmail, recoveryEmailVerifiedAt: new Date() })

const write = ({ nina, teacher }: Records, values: object = {}, browser: TestBrowser = teacher) =>
  codeOf(browser, 'POST', ENTRIES, { pupilIds: [nina.id], ...WORD, ...values })

const signing = async (browser: TestBrowser, row: { id: string; version: number }, kind: string) =>
  codeOf(browser, 'POST', '/api/family/record/signatures', {
    ...{ kind, id: row.id, version: row.version },
  })

test.group('Notebook', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('carries the same word to several pupils, or to none', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { nina, lea, classmateOfPaul } = day
    const pupilIds = [nina.id, lea.id]
    assert.equal(
      await write(day, { pupilIds: [...pupilIds, classmateOfPaul.id] }),
      'E_PUPIL_NOT_FOUND'
    )
    assert.lengthOf(await NotebookEntry.all(), 0)
    assert.isNull(await write(day, { pupilIds }))
    assert.lengthOf(await NotebookEntry.all(), 2)
    const lines = await DataAccess.query().where({ action: 'record.write', isChange: true })
    assert.sameMembers(
      lines.map(({ targetId }) => targetId),
      pupilIds
    )
  })

  test('is corrected by its author until the family reads it', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { teacher, martin, watcher, lastEntry, schoolLife, school } = day
    await write(day)
    const change = async (browser: TestBrowser, text: string) => {
      const { id, version } = await lastEntry()
      return codeOf(browser, 'PUT', `${ENTRIES}/${id}`, { ...WORD, text, version })
    }
    assert.isNull(await change(teacher, 'Livre oublié'))
    assert.equal(await change(watcher.browser, 'Autre'), 'E_ENTRY_NOT_FOUND')
    at('18:05')
    await renewSession(client, teacher, martin.id)
    await renewSession(client, schoolLife, school.person.id)
    assert.equal(await change(teacher, 'Cahier oublié'), 'E_ALREADY_SHOWN')
    assert.isNull(await change(schoolLife, 'Cahier oublié'))
    const { id, version } = await lastEntry()
    const remove = (browser: TestBrowser) =>
      codeOf(browser, 'POST', `${ENTRIES}/${id}/remove`, { version })
    assert.equal(await remove(teacher), 'E_ALREADY_SHOWN')
    assert.isNull(await remove(schoolLife))
  })
})

test.group('Pupil record | who can be chosen', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are the pupils that a teacher has, and everybody for the others', async ({
    client,
    assert,
  }) => {
    const day = await openRecords(client)
    const { teacher, watcher, classmateOfPaul, classB, classOfPaul, mother } = day
    const search = async (browser: TestBrowser, name: string) => {
      const { pupils } = await dataOf(browser, 'GET', `/api/records/pupils?name=${name}`)
      return pupils.map(({ firstName }: any) => firstName)
    }
    assert.deepEqual(await search(teacher, 'nina'), ['Nina'])
    assert.isEmpty(await search(teacher, classmateOfPaul.firstName))
    assert.lengthOf(await search(watcher.browser, classmateOfPaul.firstName), 1)
    const listed = async (browser: TestBrowser, id: string) => {
      const { pupils } = await dataOf(browser, 'GET', `/api/records/groups/${id}/pupils`)
      return pupils.length
    }
    assert.isAbove(await listed(teacher, classB.id), 0)
    assert.equal(await listed(teacher, classOfPaul.id), 0)
    const { groups } = await dataOf(teacher, 'GET', '/api/records/groups')
    const ids = groups.map(({ id }: any) => id)
    assert.include(ids, classB.id)
    assert.notInclude(ids, classOfPaul.id)
    assert.equal(await codeOf(mother, 'GET', '/api/records/groups'), 'E_RIGHT_MISSING')
  })
})

test.group('Family | record', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('is signed by a guardian with a full access', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { mother, father, aunt, pupil, schoolLife, lastEntry, lastMeasure, seenBy } = day
    await write(day, { publication: 'now' }, schoolLife)
    await day.punish({ publication: 'now' }, schoolLife)
    const word = await lastEntry()
    const measure = await lastMeasure()
    assert.equal(await signing(aunt, word, 'entry'), 'E_RIGHT_MISSING')
    assert.equal(await signing(pupil, word, 'entry'), 'E_RIGHT_MISSING')
    assert.isNull(await signing(mother, word, 'entry'))
    assert.isNull(await signing(mother, word, 'entry'))
    assert.isNull(await signing(mother, measure, 'measure'))
    assert.lengthOf(await RecordSignature.all(), 2)
    const states = async (browser: TestBrowser) => {
      const { canSign, entries } = await seenBy(browser)
      return [canSign, entries[0].isSigned, entries[0].isSignedByMe]
    }
    assert.deepEqual(await states(mother), [true, true, true])
    assert.deepEqual(await states(father), [true, true, false])
    assert.deepEqual(await states(aunt), [false, true, false])
    const stranger = await signInAs(client, day.martin.id)
    assert.equal(await signing(stranger, word, 'entry'), 'E_ENTRY_NOT_FOUND')
  })

  test('cannot be signed before it is shown, nor once it has changed', async ({
    client,
    assert,
  }) => {
    const day = await openRecords(client)
    const { mother, schoolLife, lastEntry } = day
    await write(day)
    assert.equal(await signing(mother, await lastEntry(), 'entry'), 'E_ENTRY_NOT_FOUND')
    await write(day, { publication: 'now' }, schoolLife)
    const read = await NotebookEntry.query().orderBy('shownFrom').firstOrFail()
    assert.isNull(await signing(mother, read, 'entry'))
    const change = { ...WORD, text: 'Autre mot', version: read.version }
    assert.isNull(await codeOf(schoolLife, 'PUT', `${ENTRIES}/${read.id}`, change))
    assert.lengthOf(await RecordSignature.all(), 0)
    assert.equal(await signing(mother, read, 'entry'), 'E_CHANGED_MEANWHILE')
  })

  test('is read by a head teacher, for their class and without the incident', async ({
    client,
    assert,
  }) => {
    const day = await openRecords(client)
    const { martin, nina, teacher, schoolLife, punish, report } = day
    assert.equal(await codeOf(teacher, 'GET', '/api/records/classes'), 'E_RIGHT_MISSING')
    const link = { teacherId: martin.id, groupId: day.classB.id, startsOn: '2026-09-01' }
    await HeadTeacher.create(link)
    const reported = await report([[nina.id, 'author']], {}, schoolLife)
    const incidentId = reported.body().data.id
    await punish({ publication: 'now', incidentId }, schoolLife)
    await punish({ publication: 'held' }, schoolLife)
    const headTeacher = await signInAs(client, martin.id)
    const { measures } = await dataOf(headTeacher, 'GET', '/api/records/classes')
    assert.lengthOf(measures, 1)
    assert.notProperty(measures[0], 'incidentId')
  })

  test('is announced once to each guardian, and never at night', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { messages } = await useMail(cleanup)
    const day = await openRecords(client)
    await giveEmail(day.anna, 'anna@mail.example')
    await giveEmail(day.bruno, 'bruno@mail.example')
    await day.punish()
    await write(day)
    await write(day, { needsSignature: false, text: 'Sortie jeudi' })
    assert.deepEqual(await warnOfRecords(), { warned: 0 })
    at('23:00')
    assert.deepEqual(await warnOfRecords(), { warned: 0 })
    at('09:00', '2026-10-06')
    assert.deepEqual(await warnOfRecords(), { warned: 2 })
    assert.deepEqual(await warnOfRecords(), { warned: 0 })
    const jobs = await listJobs()
    assert.isFalse(jobs.some(({ text }) => text.includes('@mail')))
    assert.isEmpty(await runJobs())
    assert.sameMembers(
      messages.map(({ to }) => to[0]),
      ['anna@mail.example', 'bruno@mail.example']
    )
    for (const { subject, text } of messages)
      for (const secret of ['Nina', REASON, 'Matériel', 'uniti'])
        assert.notInclude(`${subject} ${text}`, secret)
  })
})

test.group('Pupil record | erasing', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('leaves what the law keeps, and the incident with it', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { nina, report, punish, prepare, pronounce, schoolLife } = day
    const idOf = (response: { body(): any }) => response.body().data.id as string
    const kept = idOf(await report([[nina.id, 'author']], {}, schoolLife))
    const lost = idOf(await report([[nina.id, 'witness']], {}, schoolLife))
    await prepare({ type: 'expulsion', incidentId: kept })
    await pronounce({ decidedBy: 'board' })
    await punish({ incidentId: lost }, schoolLife)
    await write(day)
    await SupportPlan.create({
      ...{ pupilId: nina.id, authorId: day.martin.id, type: 'pap', version: 1 },
      ...{ startsOn: '2026-09-01', endsOn: '2026-10-01', agreedOn: null, adjustments: ['x'] },
    })
    assert.deepEqual(await purgeRecords(), { measures: 0, entries: 0, incidents: 0, plans: 0 })
    const later = DateTime.fromISO('2030-01-10T04:40:00Z')
    assert.deepEqual(await purgeRecords(later), { measures: 1, entries: 1, incidents: 1, plans: 1 })
    const [measure, ...others] = await Measure.all()
    assert.isEmpty(others)
    assert.equal(measure.type, 'expulsion')
    const incidents = await Incident.all()
    assert.deepEqual(
      incidents.map(({ id }) => id),
      [kept]
    )
  })

  test('hides what is too old before the task has run', async ({ client, assert }) => {
    const day = await openRecords(client)
    await day.punish({ publication: 'now' }, day.schoolLife)
    await Measure.query().update({ erasedOn: '2026-10-04' })
    assert.isEmpty(await day.measuresSeenBy(day.mother))
    const { measures } = await dataOf(day.schoolLife, 'GET', '/api/measures?view=all')
    assert.isEmpty(measures)
  })
})
