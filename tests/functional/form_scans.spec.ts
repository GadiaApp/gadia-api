import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import type { SheetZone } from '#contracts/paper_forms'
import Form from '#models/form'
import FormPage from '#models/form_page'
import FormScan from '#models/form_scan'
import FormSheet from '#models/form_sheet'
import Group from '#models/group'
import Level from '#models/level'
import PupilChoice from '#models/pupil_choice'
import SchoolYear from '#models/school_year'
import StoredFile from '#models/stored_file'
import { purgePictures } from '#services/paper_forms/form_pages'
import type { Picture } from '#services/paper_forms/reader/ink'
import { shortNumber } from '#services/paper_forms/sheet_number'
import { findSubject } from '#tests/helpers/courses'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { runJobs } from '#tests/helpers/jobs'
import { listAccesses } from '#tests/helpers/logs'
import { blankPage, copyPage, drawPages, GESTURES, makeScan } from '#tests/helpers/paper_scans'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const LONG_MS = 60_000
const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }

/**
 * Léa and Nina of 2de B choose two subjects among three. Their sheets are printed.
 */
async function setup(client: ApiClient, isSigned = false) {
  const { lea, pupilOfMartin: nina } = await createFamilies()
  const { browser, person } = await signInStaff(client, 'management')
  const next = await SchoolYear.create(NEXT)
  const level = await Level.create({ name: 'Première', position: 20 })
  const [arts, maths, physics] = await Promise.all(
    ['Arts', 'Maths', 'Physique'].map((name) => findSubject(name))
  )
  const year = `/api/years/${next.id}`
  const offer = { minSize: 1, maxSize: 35, maxTogether: 2 }
  await dataOf(browser, 'PUT', `${year}/levels/${level.id}/electives`, {
    ...{ version: 0, blocks: 2 },
    offers: [arts, maths, physics].map(({ id }) => ({ ...offer, subjectId: id })),
  })
  const { id } = await dataOf(browser, 'POST', `${year}/forms`, {
    ...{ levelId: level.id, title: 'Spécialités', question: 'Lesquelles ?', isSigned },
    ...{ giveBackTo: null, giveBackOn: null },
  })
  const url = `/api/forms/${id}`
  const { id: classId } = await Group.query().where('name', '2de B').firstOrFail()
  await dataOf(browser, 'POST', `${url}/sheets`, { version: 1, classIds: [classId] })

  const sheetOf = (pupilId: string) =>
    FormSheet.query().where({ formId: id, pupilId }).firstOrFail()
  const zones = async () => {
    const form = await Form.findOrFail(id)
    return new Map(form.zones!.normal.map((zone) => [zone.name, zone]))
  }

  /**
   * The sheet of a pupil as it comes back, with what a hand did on it
   */
  const fill = async (
    pupilId: string,
    hand: (page: Picture, zone: (name: string) => SheetZone) => void
  ) => {
    const sheet = await sheetOf(pupilId)
    const response = await browser.send('GET', `/api/form-sheets/${sheet.id}/file`)
    const [page] = await drawPages(Buffer.from(response.body()))
    const places = await zones()
    hand(page, (name) => places.get(name)!)
    return copyPage(page, { degrees: 1 })
  }
  const tick = (pupilId: string, ...subjects: { id: string }[]) =>
    fill(pupilId, (page, zone) => {
      for (const subject of subjects) GESTURES.blacken(page, zone(subject.id))
    })
  const send = (scan: Buffer) => browser.upload('POST', `${url}/scans`, 'file', scan, 'copieur.pdf')
  const scan = async (...pages: Picture[]) => {
    const response = await send(makeScan(pages))
    response.assertStatus(200)
    const errors = await runJobs()
    if (errors.length > 0) throw errors[0]
  }
  const rolesOf = async () => {
    const scans = await dataOf(browser, 'GET', `${url}/scans`)
    return scans.flatMap(({ pages }: any) => pages.map(({ role }: any) => role))
  }
  const standing = async (pupilId: string) => {
    const { pupils } = await dataOf(browser, 'GET', url)
    return pupils.find((one: any) => one.id === pupilId)
  }
  const decide = async (pupilId: string, subjects: { id: string }[], as = browser) => {
    const sheet = await sheetOf(pupilId)
    return codeOf(as, 'PUT', `/api/form-sheets/${sheet.id}/answer`, {
      version: sheet.version,
      subjectIds: subjects.map((subject) => subject.id),
    })
  }
  const save = (more = {}) =>
    codeOf(browser, 'POST', `${url}/choices`, { replacedIds: [], keptIds: [], ...more })
  return {
    ...{ lea, nina, browser, person, next, level, arts, maths, physics, id, url, classId },
    ...{ sheetOf, fill, tick, send, scan, rolesOf, standing, decide, save },
  }
}

test.group('Form scans', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('settles a clear sheet, and accounts for every page', async ({ client, assert }) => {
    const { lea, nina, arts, maths, physics, tick, scan, rolesOf, standing } = await setup(client)
    const clear = await tick(lea.id, physics, arts)
    await scan(clear, blankPage(), await tick(nina.id, maths), clear)
    assert.deepEqual(await rolesOf(), ['read', 'blank', 'review', 'duplicate'])
    const first = await standing(lea.id)
    assert.containsSubset(first.sheet, { state: 'answered', isDecided: false })
    assert.deepEqual(first.sheet.answerIds, [arts.id, physics.id])
    const second = await standing(nina.id)
    assert.containsSubset(second.sheet, { state: 'review', review: ['count'], answerIds: null })

    const [row] = await FormScan.all()
    assert.containsSubset(row.serialize(), { state: 'read', fileId: null, pageCount: 4 })
    const kept = await StoredFile.query().whereNull('deletedAt').where('name', 'form-page')
    assert.lengthOf(kept, 3)
    const files = await StoredFile.query().whereNull('deletedAt').where('name', 'form-scan')
    assert.lengthOf(files, 0)
  }).timeout(LONG_MS)

  test('asks a person when the same sheet comes back with another answer', async ({
    client,
    assert,
  }) => {
    const { lea, arts, maths, physics, tick, scan, rolesOf, standing, decide } = await setup(client)
    await scan(await tick(lea.id, arts, maths))
    await scan(await tick(lea.id, arts, physics))
    const { sheet } = await standing(lea.id)
    assert.containsSubset(sheet, { state: 'review', review: ['versions'] })
    assert.deepEqual(await rolesOf(), ['review', 'review'])
    assert.isNull(await decide(lea.id, [arts, physics]))
    assert.containsSubset(await standing(lea.id), {
      sheet: { state: 'answered', isDecided: true, answerIds: [arts.id, physics.id] },
    })
    await scan(await tick(lea.id, arts, physics))
    const after = await standing(lea.id)
    assert.equal(after.sheet.state, 'answered')
  }).timeout(LONG_MS)

  test('waits for a signature, and takes the signed sheet by itself', async ({
    client,
    assert,
  }) => {
    const { lea, arts, maths, fill, scan, standing } = await setup(client, true)
    const sign = (isSigned: boolean) =>
      fill(lea.id, (page, zone) => {
        for (const { id } of [arts, maths]) GESTURES.blacken(page, zone(id))
        if (isSigned) GESTURES.sign(page, zone('signature'))
      })
    await scan(await sign(false))
    const before = await standing(lea.id)
    assert.containsSubset(before.sheet, { state: 'review', review: ['signature'] })
    await scan(await sign(true))
    const after = await standing(lea.id)
    assert.containsSubset(after.sheet, { state: 'answered', answerIds: [arts.id, maths.id] })
  }).timeout(LONG_MS)

  test('links a page that nobody could read, by its short number', async ({ client, assert }) => {
    const { browser, lea, arts, maths, fill, scan, rolesOf, standing, decide, sheetOf } =
      await setup(client)
    await scan(
      await fill(lea.id, (page, zone) => {
        for (const name of ['top', 'bottom']) GESTURES.stain(page, zone(name))
      })
    )
    assert.deepEqual(await rolesOf(), ['unreadable'])
    const page = await FormPage.firstOrFail()
    const sheet = await sheetOf(lea.id)
    const url = `/api/form-pages/${page.id}/sheet`
    assert.equal(await codeOf(browser, 'POST', url, { short: '0000-0000' }), 'E_SHEET_NOT_FOUND')
    const short = shortNumber(sheet.number).toLowerCase().replace('-', ' ')
    assert.deepEqual(await dataOf(browser, 'POST', url, { short }), { sheetId: sheet.id })
    const { sheet: linked } = await standing(lea.id)
    assert.containsSubset(linked, { state: 'review', review: ['attached'] })
    assert.isNull(await decide(lea.id, [arts, maths]))
    assert.deepEqual(await rolesOf(), ['read'])
  }).timeout(LONG_MS)

  test('shows the sheet beside its picture, and logs it', async ({ client, assert }) => {
    const { browser, lea, maths, tick, scan, sheetOf } = await setup(client)
    await scan(await tick(lea.id, maths))
    const sheet = await sheetOf(lea.id)
    const content = await dataOf(browser, 'GET', `/api/form-sheets/${sheet.id}`)
    const [page] = content.pages
    assert.containsSubset(page, { isStraight: true, hasPicture: true })
    for (const { x, y, width, height } of content.zones)
      assert.isTrue(x > 0 && y > 0 && x + width < 1 && y + height < 1)
    const picture = await browser.send('GET', `/api/form-pages/${page.id}/picture`)
    picture.assertStatus(200)
    picture.assertHeader('content-type', 'image/png')
    picture.assertHeader('cache-control', 'private, no-store')
    const accesses = await listAccesses()
    const seen = accesses.filter(({ targetId }) => targetId === lea.id)
    assert.includeMembers(
      seen.map(({ targetKind }) => targetKind),
      ['pupil', 'pupil_document']
    )
  }).timeout(LONG_MS)

  test('saves the choices, and never replaces one without being told', async ({
    client,
    assert,
  }) => {
    const { lea, nina, level, next, arts, maths, physics, browser, decide, save } =
      await setup(client)
    await dataOf(browser, 'PUT', `/api/years/${next.id}/choices`, {
      ...{ pupilIds: [lea.id], levelId: level.id },
      subjectIds: [maths.id, physics.id],
    })
    await decide(lea.id, [arts, maths])
    await decide(nina.id, [arts, physics])
    const choiceOf = async (pupilId: string) => {
      const row = await PupilChoice.query().where({ pupilId }).preload('subjects').first()
      return row?.subjects.map(({ name }) => name).toSorted() ?? null
    }
    assert.equal(await save(), 'E_CHOICES_DIFFER')
    assert.isNull(await choiceOf(nina.id))
    assert.isNull(await save({ keptIds: [lea.id] }))
    assert.deepEqual(await choiceOf(lea.id), ['Maths', 'Physique'])
    assert.deepEqual(await choiceOf(nina.id), ['Arts', 'Physique'])
    assert.isNull(await save({ replacedIds: [lea.id] }))
    assert.deepEqual(await choiceOf(lea.id), ['Arts', 'Maths'])
    assert.isNull(await save())
  }).timeout(LONG_MS)

  test('refuses an answer that the sheet does not offer', async ({ client, assert }) => {
    const { browser, lea, arts, maths, physics, level, decide, sheetOf } = await setup(client)
    assert.equal(await decide(lea.id, [arts]), 'E_ANSWER_REFUSED')
    assert.equal(await decide(lea.id, [arts, maths, physics]), 'E_ANSWER_REFUSED')
    assert.equal(await decide(lea.id, [arts, level]), 'E_ANSWER_REFUSED')
    assert.isNull(await decide(lea.id, []))
    const { id } = await sheetOf(lea.id)
    const late = { version: 1, subjectIds: [arts.id, maths.id] }
    const url = `/api/form-sheets/${id}/answer`
    assert.equal(await codeOf(browser, 'PUT', url, late), 'E_CHANGED_MEANWHILE')
  }).timeout(LONG_MS)

  test('keeps the sheet of their own child out of reach', async ({ client, assert }) => {
    const { browser, person, lea, arts, maths, tick, scan, standing, decide, save, sheetOf } =
      await setup(client)
    await addGuardian(person, lea)
    await scan(await tick(lea.id, arts, maths))
    const own = await standing(lea.id)
    assert.containsSubset(own.sheet, { isOwnFamily: true, answerIds: null, state: 'answered' })
    const { id } = await sheetOf(lea.id)
    const page = await FormPage.firstOrFail()
    for (const url of [`/api/form-sheets/${id}`, `/api/form-pages/${page.id}/picture`])
      assert.equal(await codeOf(browser, 'GET', url), 'E_STRUCTURE_NOT_FOUND')
    assert.equal(await decide(lea.id, [arts, maths]), 'E_OWN_FAMILY')
    assert.isNull(await save())
    assert.lengthOf(await PupilChoice.all(), 0)
  }).timeout(LONG_MS)

  test('shows nothing to those who follow another level', async ({ client, assert }) => {
    const { url, lea, arts, maths, fill, tick, scan, sheetOf } = await setup(client)
    const stained = await fill(lea.id, (page, zone) => {
      for (const name of ['top', 'bottom']) GESTURES.stain(page, zone(name))
    })
    await scan(await tick(lea.id, arts, maths), stained)
    const elsewhere = await Level.create({ name: 'Cinquième', position: 1 })
    const { browser } = await signInStaff(client, 'school_life', [elsewhere.id])
    assert.deepEqual(await dataOf(browser, 'GET', `${url}/scans`), [])
    const sheet = await sheetOf(lea.id)
    const pages = await FormPage.all()
    const answer = { version: sheet.version, subjectIds: [arts.id, maths.id] }
    const refused: [Parameters<typeof codeOf>[1], string, object?][] = [
      ['GET', `/api/form-sheets/${sheet.id}`],
      ['PUT', `/api/form-sheets/${sheet.id}/answer`, answer],
      ...pages.map(({ id }): ['GET', string] => ['GET', `/api/form-pages/${id}/picture`]),
    ]
    for (const [method, address, body] of refused)
      assert.equal(await codeOf(browser, method, address, body), 'E_STRUCTURE_NOT_FOUND', address)
    const [, lost] = pages.toSorted((a, b) => a.position - b.position)
    const link = { short: shortNumber(sheet.number) }
    const attach = `/api/form-pages/${lost.id}/sheet`
    assert.equal(await codeOf(browser, 'POST', attach, link), 'E_SHEET_NOT_FOUND')
    assert.equal(await codeOf(browser, 'POST', `${url}/close`), 'E_RIGHT_MISSING')
  }).timeout(LONG_MS)

  test('keeps nothing of a file that it refuses', async ({ client, assert }) => {
    const { browser, url, send } = await setup(client)
    const response = await send(Buffer.from('not a PDF'))
    response.assertStatus(200)
    assert.deepEqual(await runJobs(), [])
    const [scan] = await dataOf(browser, 'GET', `${url}/scans`)
    assert.containsSubset(scan, { state: 'refused', problem: 'broken', pages: [] })
    const files = await StoredFile.query().whereNull('deletedAt')
    assert.lengthOf(files, 0)
    const empty = await send(Buffer.alloc(0))
    assert.equal(empty.body().error.code, 'E_FILE_EMPTY')
  }).timeout(LONG_MS)

  test('receives nothing once it is closed, and erases its pictures later', async ({
    client,
    assert,
  }) => {
    const { browser, url, lea, arts, maths, tick, scan, send, decide } = await setup(client)
    const page = await tick(lea.id, arts, maths)
    await scan(page)
    assert.isNull(await codeOf(browser, 'POST', `${url}/close`))
    const late = await send(makeScan([page]))
    assert.equal(late.body().error.code, 'E_FORM_CLOSED')
    assert.equal(await decide(lea.id, [arts, maths]), 'E_FORM_CLOSED')
    assert.equal(await purgePictures('2026-10-31'), 0)
    assert.equal(await purgePictures('2026-11-02'), 1)
    const pages = await FormPage.query().whereNotNull('imageId')
    assert.lengthOf(pages, 0)
  }).timeout(LONG_MS)

  test('keeps the pictures that are signed until the year starts', async ({ client, assert }) => {
    const { browser, url, lea, arts, maths, tick, scan } = await setup(client, true)
    await scan(await tick(lea.id, arts, maths))
    await codeOf(browser, 'POST', `${url}/close`)
    assert.equal(await purgePictures('2027-08-31'), 0)
    assert.equal(await purgePictures('2027-09-01'), 1)
  }).timeout(LONG_MS)
})
