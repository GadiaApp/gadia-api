import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Guardianship from '#models/guardianship'
import HeadTeacher from '#models/head_teacher'
import ImportFile from '#models/import_file'
import Person from '#models/person'
import SchoolSettings from '#models/school_settings'
import SchoolYear from '#models/school_year'
import { openStaffNumber } from '#services/staff_number'
import type { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import {
  FORBIDDEN,
  inLatin,
  OFFICIAL_NUMBERS,
  officialFiles,
  zip,
} from '#tests/helpers/official_files'
import { runJobs } from '#tests/helpers/jobs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

async function setup(client: ApiClient, source = 'official') {
  await createFamilies()
  const { browser } = await signInStaff(client, 'management')
  const { id: yearId } = await SchoolYear.query()
    .where('startsOn', '<=', '2026-10-01')
    .firstOrFail()
  const open = () => openImport(browser, yearId, source)
  return { browser, open, ...(await open()) }
}

async function openImport(browser: TestBrowser, yearId: string, source: string) {
  const { id } = await dataOf(browser, 'POST', '/api/imports', { yearId, source })
  const url = `/api/imports/${id}`
  const send = async (content: Buffer, path = 'official-files') => {
    const response = await browser.upload('POST', `${url}/${path}`, 'file', content, 'a.xml')
    return response.body().error?.code ?? null
  }
  const read = () => dataOf(browser, 'GET', url)
  const check = async () => {
    const code = await codeOf(browser, 'POST', `${url}/check`)
    return code ? [new Error(code)] : runJobs()
  }
  const apply = async (schoolCode?: string) => {
    const { fingerprint } = await read()
    const code = await codeOf(browser, 'POST', `${url}/apply`, { fingerprint, schoolCode })
    const errors = await runJobs()
    return code ?? errors[0]?.message ?? null
  }
  return { url, send, read, check, apply }
}

const everyFile = () => [
  { name: 'sts_emp_0699999Z_2026.xml', content: Buffer.from(officialFiles.sts()) },
  { name: 'Nomenclature.xml', content: inLatin(officialFiles.nomenclature()) },
  { name: 'Structures.xml', content: inLatin(officialFiles.structures()) },
  { name: 'ElevesSansAdresses.xml', content: inLatin(officialFiles.pupils()) },
  { name: 'ResponsablesAvecAdresses.xml', content: inLatin(officialFiles.guardians()) },
]

test.group('Official imports', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('take the files one by one, or all in an archive', async ({ client, assert }) => {
    const { send, read } = await setup(client)
    assert.isNull(await send(inLatin(officialFiles.pupils())))
    const first = await read()
    assert.deepEqual(first.missing, [
      'sts',
      'siecle_nomenclature',
      'siecle_structures',
      'siecle_guardians',
    ])
    assert.isNull(await send(zip(everyFile())))
    const { officialFiles: files, missing, source } = await read()
    assert.lengthOf(files, 5)
    assert.deepEqual([missing, source], [[], 'official'])
  })

  test('never write what Gadia does not read', async ({ client, assert }) => {
    const { send } = await setup(client)
    assert.isNull(await send(zip(everyFile())))
    const { rows: tables } = await db.rawQuery(
      `select table_name as name from information_schema.tables where table_schema = 'public'`
    )
    for (const { name } of tables) {
      const { rows } = await db.rawQuery(`select to_jsonb(t)::text as text from "${name}" t`)
      const files = name === 'import_files' ? await ImportFile.all() : []
      const texts = [
        ...rows.map(({ text }: { text: string }) => text),
        ...files.map(({ content }) => content.toString('utf8')),
      ].join('\n')
      for (const value of Object.values(FORBIDDEN)) assert.notInclude(texts, value, name)
      const kept = Object.values(OFFICIAL_NUMBERS).filter((value) => texts.includes(value))
      assert.lengthOf(kept, name === 'import_files' ? 3 : 0, name)
    }
  })

  test('refuse another school or another year', async ({ client, assert }) => {
    const { send, read } = await setup(client)
    assert.equal(await send(Buffer.from(officialFiles.sts({ year: '2025' }))), 'E_FILE_OTHER_YEAR')
    assert.isNull(await send(Buffer.from(officialFiles.sts())))
    const other = inLatin(officialFiles.pupils({ school: '0691111A' }))
    assert.equal(await send(other), 'E_FILE_OTHER_SCHOOL')
    const mixed = [{ name: 'a.xml', content: other }, ...everyFile().slice(1, 3)]
    assert.equal(await send(zip(mixed)), 'E_FILE_OTHER_SCHOOL')
    const { officialFiles: files } = await read()
    assert.lengthOf(files, 1)

    await SchoolSettings.create({ name: 'Lycée', officialCode: '0691111A' })
    assert.equal(await send(Buffer.from(officialFiles.sts())), 'E_FILE_OTHER_SCHOOL')
    assert.isNull(await send(Buffer.from(officialFiles.sts({ school: '0691111A' }))))
  })

  test('write a whole school, and find nothing to change the second time', async ({
    client,
    assert,
  }) => {
    const { browser, url, send, check, read, apply, open } = await setup(client)
    await send(zip(everyFile()))
    await check()
    const { counts, schoolCode, isSchoolKnown, openDoubts } = await read()
    assert.deepEqual([schoolCode, isSchoolKnown, openDoubts], ['0699999Z', false, 0])
    assert.isEmpty(counts.filter(({ action }: { action: string }) => action === 'error'))
    assert.isNull(await codeOf(browser, 'PUT', `${url}/decisions`, { acceptAccess: 'full' }))
    await runJobs()

    assert.equal(await apply(), 'E_SCHOOL_TO_CONFIRM')
    assert.equal(await apply('0691111A'), 'E_SCHOOL_TO_CONFIRM')
    assert.isNull(await apply('0699999Z'))
    const { state } = await read()
    assert.equal(state, 'applied')
    const settings = await SchoolSettings.firstOrFail()
    assert.equal(settings.officialCode, '0699999Z')

    const pupil = await Person.query()
      .where({ nationalNumber: OFFICIAL_NUMBERS.pupil })
      .firstOrFail()
    assert.deepEqual([pupil.firstName, pupil.birthPlace], ['Émile', 'Lyon'])
    const enrolments = await Enrolment.query().where({ pupilId: pupil.id }).preload('group')
    assert.sameMembers(
      enrolments.map((link) => link.group.name),
      ['2A', '2ANG2']
    )
    const links = await Guardianship.query().where({ pupilId: pupil.id }).preload('guardian')
    assert.sameMembers(
      links.map(({ guardian, access }) => `${guardian.firstName} ${access}`),
      ['Ana full', 'Jo none']
    )
    const helene = await Person.findByOrFail('firstName', 'Hélène')
    assert.equal(openStaffNumber(helene), OFFICIAL_NUMBERS.staff)
    const [head] = await HeadTeacher.query().where({ teacherId: helene.id }).preload('group')
    assert.equal(head.group.name, '2A')
    const course = await Course.query()
      .whereHas('groups', (groups) => groups.where('name', '2ANG2'))
      .preload('teachings')
      .preload('subject')
      .firstOrFail()
    assert.lengthOf(course.teachings, 2)
    assert.equal(course.subject.name, 'Anglais')
    assert.isNull(await Person.findBy('lastName', 'DURAND'))
    assert.isNull(await Person.findBy('lastName', 'PETIT'))

    const second = await open()
    await second.send(zip(everyFile()))
    await second.check()
    const again = await second.read()
    assert.isTrue(again.isSchoolKnown)
    assert.deepEqual(
      [...new Set(again.counts.map(({ action }: { action: string }) => action))].sort(),
      ['absent', 'note']
    )
    assert.isNull(await second.apply())
  })

  test('work with two files out of five', async ({ client, assert }) => {
    const { send, check, read, apply, open } = await setup(client)
    await send(inLatin(officialFiles.pupils()))
    await send(inLatin(officialFiles.structures()))
    await check()
    const { counts } = await read()
    assert.isEmpty(counts.filter(({ action }: { action: string }) => action === 'error'))
    assert.isNull(await apply('0699999Z'))
    const later = await open()
    await later.send(inLatin(officialFiles.guardians()))
    await later.check()
    const { counts: next } = await later.read()
    assert.deepInclude(next, { subject: 'guardian', action: 'add', count: 2 })
    assert.isEmpty(next.filter(({ action }: { action: string }) => action === 'error'))
  })

  test('do not mix with CSV files', async ({ client, assert }) => {
    const { browser, url, send } = await setup(client)
    assert.equal(await send(Buffer.from('Nom;Prénom\nA;B\n'), 'files'), 'E_IMPORT_SOURCE')
    assert.equal(await codeOf(browser, 'POST', `${url}/check`), 'E_FILES_NOT_READY')
    await codeOf(browser, 'DELETE', url)
    const year = await SchoolYear.firstOrFail()
    const csv = await browser.send('POST', '/api/imports', {
      yearId: year.id,
    })
    const answer = await browser.upload(
      'POST',
      `/api/imports/${csv.body().data.id}/official-files`,
      'file',
      Buffer.from(officialFiles.sts()),
      'a.xml'
    )
    assert.equal(answer.body().error.code, 'E_IMPORT_SOURCE')
  })
})
