import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import testUtils from '@adonisjs/core/services/test_utils'
import Enrolment from '#models/enrolment'
import Form from '#models/form'
import FormSheet from '#models/form_sheet'
import Group from '#models/group'
import Level from '#models/level'
import SchoolYear from '#models/school_year'
import { readScan } from '#services/paper_forms/read_scan'
import { purgeChoices } from '#services/year_plan/choices'
import type { TestBrowser } from '#tests/helpers/browser'
import { findSubject } from '#tests/helpers/courses'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { drawPages, makeScan, withFile } from '#tests/helpers/paper_scans'
import { listAccesses } from '#tests/helpers/logs'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }
const TEXT = {
  title: 'Spécialités de première',
  question: 'Quelles spécialités souhaitez-vous suivre ?',
  isSigned: true,
  giveBackTo: 'au professeur principal',
  giveBackOn: '2027-05-21',
}
const LONG_MS = 60_000

/**
 * The pupils of 2de B choose two subjects among three for the next year
 */
async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { browser, person } = await signInStaff(client, 'management')
  const next = await SchoolYear.create(NEXT)
  const level = await Level.create({ name: 'Première', position: 20 })
  const subjects = await Promise.all(['Maths', 'Physique', 'Arts'].map((name) => findSubject(name)))
  const year = `/api/years/${next.id}`
  const set = (blocks: number, version = 0) =>
    codeOf(browser, 'PUT', `${year}/levels/${level.id}/electives`, {
      ...{ version, blocks },
      offers: subjects.map(({ id }) => ({
        ...{ subjectId: id, minSize: 1, maxSize: 35, maxTogether: 2 },
      })),
    })
  const create = async (): Promise<string> => {
    const { id } = await dataOf(browser, 'POST', `${year}/forms`, { levelId: level.id, ...TEXT })
    return id
  }
  const read = (id: string) => dataOf(browser, 'GET', `/api/forms/${id}`)
  const { id: classId } = await Group.query().where('name', '2de B').firstOrFail()
  const make = (id: string, version = 1, more = {}) =>
    codeOf(browser, 'POST', `/api/forms/${id}/sheets`, { version, classIds: [classId], ...more })
  return {
    ...school,
    ...{ browser, person, next, level, subjects, year, set, create, read, make, classId },
  }
}

const fetchFile = async (browser: TestBrowser, url: string) => {
  const response = await browser.send('GET', url)
  response.assertStatus(200)
  response.assertHeader('content-type', 'application/pdf')
  response.assertHeader('cache-control', 'private, no-store')
  return Buffer.from(response.body())
}

test.group('Forms', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('prints sheets that say nobody but their own pupil', async ({ client, assert }) => {
    const { browser, lea, set, create, read, make, subjects } = await setup(client)
    await set(2)
    const id = await create()
    assert.isNull(await make(id))

    const form = await read(id)
    assert.equal(form.count, 2)
    assert.deepEqual(
      form.options.map(({ label }: any) => label),
      ['Arts', 'Maths', 'Physique']
    )
    const sheets = await FormSheet.query().where('formId', id)
    const pupils = form.pupils.filter(({ sheet }: any) => sheet)
    assert.equal(form.sheetCount, sheets.length)
    assert.sameMembers(
      pupils.map((one: any) => one.id),
      sheets.map(({ pupilId }) => pupilId)
    )

    const pages = await drawPages(await fetchFile(browser, `/api/forms/${id}/file`))
    const { zones } = await Form.findOrFail(id)
    const readings = await withFile(makeScan(pages), async (file) => {
      const found = []
      const known = new Map(sheets.map(({ number }) => [number, zones!.normal]))
      for await (const { reading } of readScan(file, known)) found.push(reading)
      return found
    })
    const [guide, ...others] = readings
    assert.containsSubset(guide, { status: 'unreadable', reason: 'code' })
    assert.lengthOf(others, sheets.length)
    for (const reading of others)
      assert.containsSubset(reading, { status: 'read', isSigned: false })
    assert.sameMembers(
      others.map((reading) => ('number' in reading ? reading.number : null)),
      sheets.map(({ number }) => number)
    )
    const [first] = others
    assert.sameMembers(
      first.status === 'read' ? first.boxes.map(({ name }) => name) : [],
      subjects.map((subject) => subject.id)
    )
    assert.isTrue(sheets.some(({ pupilId }) => pupilId === lea.id))
  }).timeout(LONG_MS)

  test('keeps what is on paper, whatever changes later', async ({ client, assert }) => {
    const { browser, set, create, read, make, subjects, lea } = await setup(client)
    await set(2)
    const id = await create()
    await make(id)
    const before = await FormSheet.query().where({ formId: id, pupilId: lea.id }).firstOrFail()
    await set(3, 1)
    await subjects[0].merge({ name: 'Maths et logique' }).save()

    const form = await read(id)
    assert.equal(form.count, 2)
    assert.include(
      form.options.map(({ label }: any) => label),
      'Maths'
    )
    const change = { ...TEXT, version: form.version }
    assert.equal(await codeOf(browser, 'PUT', `/api/forms/${id}`, change), 'E_FORM_PRINTED')
    assert.equal(await codeOf(browser, 'DELETE', `/api/forms/${id}`), 'E_FORM_PRINTED')
    assert.equal(await make(id, form.version), 'E_NOTHING_TO_PRINT')
    const file = await fetchFile(browser, `/api/form-sheets/${before.id}/file`)
    assert.lengthOf(await drawPages(file), 1)
    const after = await FormSheet.query().where({ formId: id, pupilId: lea.id }).firstOrFail()
    assert.equal(after.number, before.number)
  }).timeout(LONG_MS)

  test('says what is missing before it prints', async ({ client, assert }) => {
    const { browser, set, create, make, year, level } = await setup(client)
    const id = await create()
    assert.equal(await make(id), 'E_FORM_INCOMPLETE')
    await set(2)
    assert.equal(await make(id, 7), 'E_CHANGED_MEANWHILE')
    const other = { classIds: [level.id] }
    assert.equal(await make(id, 1, other), 'E_CLASS_NOT_FOLLOWED')
    const { printedAt } = await Form.findOrFail(id)
    assert.isNull(printedAt)

    const { svg } = await dataOf(browser, 'POST', `${year}/forms/preview`, {
      ...{ levelId: level.id, isLarge: true },
      ...TEXT,
    })
    assert.isTrue(svg.startsWith('<svg'))
    assert.lengthOf(await FormSheet.all(), 0)
  }).timeout(LONG_MS)

  test('changes and forgets a form that nobody has', async ({ client, assert }) => {
    const { browser, create, read } = await setup(client)
    const id = await create()
    const change = { ...TEXT, title: 'Vœux', version: 1 }
    assert.isNull(await codeOf(browser, 'PUT', `/api/forms/${id}`, change))
    assert.containsSubset(await read(id), { title: 'Vœux', version: 2, printedAt: null })
    assert.equal(await codeOf(browser, 'PUT', `/api/forms/${id}`, change), 'E_CHANGED_MEANWHILE')
    assert.isNull(await codeOf(browser, 'DELETE', `/api/forms/${id}`))
    assert.lengthOf(await Form.all(), 0)
  })

  test('shows and prints only the levels that one follows', async ({ client, assert }) => {
    const { set, create, make, year, lea } = await setup(client)
    await set(2)
    const id = await create()
    await make(id)
    const sheet = await FormSheet.query().where({ formId: id, pupilId: lea.id }).firstOrFail()
    const elsewhere = await Level.create({ name: 'Cinquième', position: 1 })
    const { browser } = await signInStaff(client, 'school_life', [elsewhere.id])

    const [form] = await dataOf(browser, 'GET', `${year}/forms`)
    assert.equal(form.sheetCount, 0)
    const { pupils } = await dataOf(browser, 'GET', `/api/forms/${id}`)
    assert.lengthOf(pupils, 0)
    for (const url of [`/api/forms/${id}/file`, `/api/form-sheets/${sheet.id}/file`])
      assert.equal(await codeOf(browser, 'GET', url), 'E_NOTHING_TO_PRINT')

    const watcher = await signInStaff(client, 'supervisor')
    assert.equal(await codeOf(watcher.browser, 'GET', `${year}/forms`), 'E_RIGHT_MISSING')
  }).timeout(LONG_MS)

  test('leaves a line for what was printed', async ({ client, assert }) => {
    const { browser, set, create, make, lea, classId } = await setup(client)
    await set(2)
    const id = await create()
    await make(id)
    const sheet = await FormSheet.query().where({ formId: id, pupilId: lea.id }).firstOrFail()
    await fetchFile(browser, `/api/form-sheets/${sheet.id}/file`)
    const accesses = await listAccesses()
    const targets = accesses
      .filter(({ action }) => action === 'form.manage')
      .map(({ targetKind, targetId }) => `${targetKind} ${targetId}`)
    assert.include(targets, `group ${classId}`)
    assert.include(targets, `pupil ${lea.id}`)
  }).timeout(LONG_MS)

  test('logs only the classes that were served, and the one that was refused', async ({
    client,
    assert,
  }) => {
    const { set, create, level, classId } = await setup(client)
    await set(2)
    const id = await create()
    const { levelId } = await Group.findOrFail(classId)
    const { browser, person } = await signInStaff(client, 'school_life', [levelId!])
    const ask = (classIds: string[]) =>
      codeOf(browser, 'POST', `/api/forms/${id}/sheets`, { version: 1, classIds })
    const groupsSeen = async () => {
      const accesses = await listAccesses()
      return accesses
        .filter(({ personId, targetKind }) => personId === person.id && targetKind === 'group')
        .map(({ targetId, isRefused }) => [targetId, isRefused])
    }
    assert.equal(await ask([classId, level.id]), 'E_CLASS_NOT_FOLLOWED')
    assert.deepEqual(await groupsSeen(), [[level.id, true]])
    assert.lengthOf(await FormSheet.all(), 0)
    assert.isNull(await ask([classId]))
    assert.sameDeepMembers(await groupsSeen(), [
      [level.id, true],
      [classId, false],
    ])
  }).timeout(LONG_MS)

  test('lets those of some levels change their own forms only', async ({ client, assert }) => {
    const { create, year, level, classId } = await setup(client)
    const id = await create()
    const { levelId } = await Group.findOrFail(classId)
    const { browser } = await signInStaff(client, 'school_life', [levelId!])
    const change = { ...TEXT, title: 'Autre', version: 1 }
    assert.equal(await codeOf(browser, 'PUT', `/api/forms/${id}`, change), 'E_RIGHT_MISSING')
    assert.equal(await codeOf(browser, 'DELETE', `/api/forms/${id}`), 'E_RIGHT_MISSING')
    const mine = await dataOf(browser, 'POST', `${year}/forms`, { levelId: level.id, ...TEXT })
    assert.isNull(await codeOf(browser, 'PUT', `/api/forms/${mine.id}`, change))
  })

  test('keeps the sheet of a pupil who has no class for now', async ({ client, assert }) => {
    const { browser, next, level, set, create, read } = await setup(client)
    await set(2)
    const pupil = await createPerson('Maël', 'Arrivant')
    const [arrivals, latin] = await Promise.all(
      (['class', 'group'] as const).map((kind) =>
        Group.create({ schoolYearId: next.id, levelId: level.id, name: `1re ${kind}`, kind })
      )
    )
    const join = ({ id: groupId, kind }: Group) =>
      Enrolment.create({
        ...{ pupilId: pupil.id, groupId, kind },
        ...{ startsOn: next.startsOn, endsOn: next.endsOn },
      })
    const place = await join(arrivals)
    await join(latin)
    const id = await create()
    const ask = { version: 1, classIds: [arrivals.id] }
    assert.isNull(await codeOf(browser, 'POST', `/api/forms/${id}/sheets`, ask))
    await place.delete()
    const sheet = await FormSheet.query().where('pupilId', pupil.id).firstOrFail()
    const file = await fetchFile(browser, `/api/form-sheets/${sheet.id}/file`)
    assert.lengthOf(await drawPages(file), 1)
    const { pupils } = await read(id)
    assert.containsSubset(
      pupils.find((one: any) => one.id === pupil.id),
      { class: null, sheet: { id: sheet.id } }
    )
  }).timeout(LONG_MS)

  test('is only for a year that has not started', async ({ client, assert }) => {
    const { browser, level } = await setup(client)
    const running = await SchoolYear.query().where('name', '<>', NEXT.name).firstOrFail()
    const input = { levelId: level.id, ...TEXT }
    const url = `/api/years/${running.id}/forms`
    assert.equal(await codeOf(browser, 'POST', url, input), 'E_YEAR_STARTED')
  })

  test('goes away one month after the year has started', async ({ client, assert }) => {
    const { set, create, make } = await setup(client)
    await set(2)
    await make(await create())
    const purgeOn = async (day: string) => {
      const { forms } = await purgeChoices(DateTime.fromISO(`${day}T10:00:00Z`))
      return forms
    }
    assert.equal(await purgeOn('2027-10-01'), 0)
    assert.equal(await purgeOn('2027-10-02'), 1)
    assert.lengthOf(await FormSheet.all(), 0)
  }).timeout(LONG_MS)
})
