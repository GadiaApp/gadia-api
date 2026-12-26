import { createHash } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import ImportFile from '#models/import_file'
import testUtils from '@adonisjs/core/services/test_utils'
import ApplyImportJob from '#jobs/apply_import_job'
import Account from '#models/account'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Guardianship from '#models/guardianship'
import Import from '#models/import'
import Person from '#models/person'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import SecurityEvent from '#models/security_event'
import Site from '#models/site'
import { fingerprintOf } from '#services/import/import_preview'
import type { ImportPlan } from '#services/import/plan_types'
import { openStaffNumber } from '#services/staff_number'
import type { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { runJobs } from '#tests/helpers/jobs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const PUPILS = 'Nom;Prénom;Date de naissance;Classe;Téléphone'
const EMILE = 'Colin;Émile;27/01/2011;2de Z;0199000001'
const GROUPS = 'Libellé;Type;Niveau\n2de Z;Classe;\nLatin Z;Groupe;\n'
const GUARDIANS =
  'Nom;Prénom;Nom de l’élève;Prénom de l’élève;Naissance de l’élève;Accès\n' +
  'Colin;Ana;Colin;Émile;27/01/2011;Complet\nColin;Luc;Colin;Émile;27/01/2011;Suivi\n'
const TEACHERS = 'Nom;Prénom;Matières\nVidal;Inès;Grec ancien\n'
const COURSES = 'Matière;Classe;Professeur;Durée\nGrec ancien;2de Z;Inès Vidal;3\n'
const MEMBERSHIPS =
  'Groupe;Nom de l’élève;Prénom de l’élève;Naissance de l’élève\nLatin Z;Colin;Émile;27/01/2011\n'

async function openImport(browser: TestBrowser) {
  const { id: yearId } = await SchoolYear.query()
    .where('startsOn', '<=', '2026-10-01')
    .firstOrFail()
  const { id } = await dataOf(browser, 'POST', '/api/imports', { yearId })
  const url = `/api/imports/${id}`
  const read = () => dataOf(browser, 'GET', url)
  const decide = async (body: object) => {
    const code = await codeOf(browser, 'PUT', `${url}/decisions`, body)
    await runJobs()
    return code
  }
  const send = async (...texts: string[]) => {
    for (const text of texts) {
      await browser.upload('POST', `${url}/files`, 'file', Buffer.from(text), 'a.csv')
    }
    const code = await codeOf(browser, 'POST', `${url}/check`)
    return code ? [new Error(code)] : runJobs()
  }
  const ask = async () => {
    const { fingerprint } = await read()
    return codeOf(browser, 'POST', `${url}/apply`, { fingerprint })
  }
  const apply = async () => {
    const code = await ask()
    const errors = await runJobs()
    return code ?? errors[0]?.message ?? null
  }
  const items = async (filters: string) => {
    const page = await dataOf(browser, 'GET', `${url}/items${filters}`)
    return page.items
  }
  return { id, url, read, decide, send, ask, apply, items }
}

async function setup(client: ApiClient) {
  const school = await createFamilies()
  await Site.firstOrCreate({ name: 'Site principal' })
  const { person: manager, browser } = await signInStaff(client, 'management')
  return { ...school, manager, browser, ...(await openImport(browser)) }
}

const find = (firstName: string, lastName: string) =>
  Person.query().where({ firstName, lastName }).preload('account').firstOrFail()

test.group('Import | apply', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('writes a whole school at once', async ({ client, assert }) => {
    const { send, apply, read, decide, manager } = await setup(client)
    const errors = await send(
      GROUPS,
      `${PUPILS}\n${EMILE}\n`,
      GUARDIANS,
      TEACHERS,
      MEMBERSHIPS,
      COURSES,
      'Salle;Capacité\nZ101;30\n'
    )
    assert.isEmpty(errors)
    assert.isNull(await decide({ acceptAccess: 'full' }))
    assert.isNull(await apply())

    const emile = await find('Émile', 'Colin')
    assert.equal(emile.account.status, 'pending')
    assert.equal(emile.birthDate, '2011-01-27')
    const enrolments = await Enrolment.query().where('pupilId', emile.id).preload('group')
    assert.sameMembers(
      enrolments.map((link) => `${link.group.name} ${link.startsOn}`),
      ['2de Z 2026-10-01', 'Latin Z 2026-10-01']
    )
    const links = await Guardianship.query().where('pupilId', emile.id).preload('guardian')
    assert.sameMembers(
      links.map(({ guardian, access }) => `${guardian.firstName} ${access}`),
      ['Ana full', 'Luc none']
    )
    const ines = await find('Inès', 'Vidal')
    const course = await Course.query()
      .whereHas('subject', (subject) => subject.where('name', 'Grec ancien'))
      .preload('teachings')
      .preload('groups')
      .firstOrFail()
    assert.equal(course.weeklyMinutes, 180)
    assert.deepEqual([course.teachings[0].teacherId, course.groups[0].name], [ines.id, '2de Z'])
    const room = await Room.findByOrFail('name', 'Z101')
    assert.equal(room.capacity, 30)

    const events = await SecurityEvent.query().where('actorId', manager.id)
    const written = events.map(({ kind, detail }) => `${kind} ${detail}`)
    assert.includeMembers(written, ['guardian_access_changed full', 'guardian_access_changed none'])
    assert.isTrue(written.some((line) => line.startsWith('teaching_given')))
    const { state, counts, appliedAt } = await read()
    assert.equal(state, 'applied')
    assert.isNotEmpty(counts)
    assert.isNotNull(appliedAt)
    for (const table of ['import_files', 'import_items', 'import_decisions']) {
      assert.isEmpty(await db.from(table), table)
    }
  })

  test('finds nothing to change the second time', async ({ client, assert }) => {
    const { browser, send, apply } = await setup(client)
    const files = [
      GROUPS,
      `${PUPILS}\n${EMILE}\n`,
      GUARDIANS.replaceAll(/;(Complet|Suivi|Accès)/g, ''),
      TEACHERS,
      MEMBERSHIPS,
      COURSES,
      'Salle;Capacité\nZ101;30\n',
    ]
    await send(...files)
    assert.isNull(await apply())
    const second = await openImport(browser)
    await second.send(...files)
    const { counts } = await second.read()
    assert.deepEqual(
      counts.map(({ action }: any) => action),
      ['absent']
    )
  })

  test('changes a pupil, and moves them to another class', async ({ client, assert }) => {
    const { send, apply, decide, lea, classOfPaul } = await setup(client)
    await Person.query().where({ id: lea.id }).update({ birthDate: '2011-05-04' })
    await send(`${PUPILS}\nMartin;Léa;04/05/2011;${classOfPaul.name};0199000009\n`)
    const key = `conflict:${lea.id}:className`
    const wrong = await decide({ decisions: [{ key, choice: 'new' }] })
    assert.equal(wrong, 'E_DECISION_UNKNOWN')
    assert.isNull(await decide({ decisions: [{ key, choice: 'file' }] }))
    assert.isNull(await apply())
    const after = await Enrolment.query()
      .where({ pupilId: lea.id, kind: 'class' })
      .orderBy('startsOn')
    assert.deepEqual(
      after.map(({ endsOn }) => endsOn),
      ['2026-09-30', after[1]?.endsOn]
    )
    assert.deepEqual([after[1].groupId, after[1].startsOn], [classOfPaul.id, '2026-10-01'])
    const { phone } = await Person.findOrFail(lea.id)
    assert.equal(phone, '0199000009')
  })

  test('ends the schooling that the school chose to end', async ({ client, assert }) => {
    const { send, apply, decide, lea, items } = await setup(client)
    await send(GROUPS, `${PUPILS}\n${EMILE}\n`)
    const absents = await items('?action=absent')
    assert.include(
      absents.map(({ key }: any) => key),
      `absent:pupil:${lea.id}`
    )
    const choose = (choice: string) =>
      decide({ decisions: [{ key: `absent:pupil:${lea.id}`, choice }] })
    assert.equal(await choose('2031-01-01'), 'E_DECISION_UNKNOWN')
    assert.isNull(await choose('2026-10-09'))
    assert.isNull(await apply())
    const left = await Enrolment.query().where({ pupilId: lea.id })
    assert.isTrue(left.every(({ endsOn }) => endsOn === '2026-10-09'))
  })

  test('waits until every doubt has an answer', async ({ client, assert }) => {
    const { send, ask, apply, read, decide, lea, items } = await setup(client)
    await Person.query().where({ id: lea.id }).update({ birthDate: '2011-05-04' })
    await send(GROUPS, `${PUPILS}\nMartin;Léa;09/09/2011;2de Z;\n`)
    const before = await read()
    assert.equal(before.openDoubts, 1)
    assert.equal(await ask(), 'E_DOUBTS_LEFT')
    const [{ key }] = await items('?action=doubt')
    assert.equal(
      await decide({ decisions: [{ key, choice: lea.id.replace(/^./, '0') + '0' }] }),
      'E_DECISION_UNKNOWN'
    )
    assert.isNull(await decide({ decisions: [{ key, choice: 'new' }] }))
    const after = await read()
    assert.equal(after.openDoubts, 0)
    assert.isNull(await apply())
    assert.lengthOf(await Person.query().where({ firstName: 'Léa', lastName: 'Martin' }), 2)
  })

  test('writes nothing when the school has changed since', async ({ client, assert }) => {
    const { send, ask, read, apply } = await setup(client)
    await send(GROUPS, `${PUPILS}\n${EMILE}\n`)
    const { fingerprint } = await read()
    assert.isNull(await ask())
    const { id: schoolYearId } = await SchoolYear.query()
      .where('startsOn', '<=', '2026-10-01')
      .firstOrFail()
    await Group.create({ schoolYearId, kind: 'class', name: '2de Z', levelId: null })
    assert.isEmpty(await runJobs())
    const after = await read()
    assert.deepEqual([after.state, after.failure], ['ready', 'SCHOOL_CHANGED'])
    assert.notEqual(after.fingerprint, fingerprint)
    assert.isNull(await Person.findBy('lastName', 'Colin'))
    assert.isNull(await apply())
    assert.isNotNull(await Person.findBy('lastName', 'Colin'))
  })

  test('refuses another preview than the one on the screen', async ({ client, assert }) => {
    const { browser, url, send, read } = await setup(client)
    await send(GROUPS)
    const body = { fingerprint: 'a'.repeat(64) }
    assert.equal(await codeOf(browser, 'POST', `${url}/apply`, body), 'E_PREVIEW_CHANGED')
    const { person } = await signInStaff(client, 'management')
    await Import.query().update({ checkerId: person.id })
    const { fingerprint } = await read()
    const colleague = await codeOf(browser, 'POST', `${url}/apply`, { fingerprint })
    assert.equal(colleague, 'E_PREVIEW_OF_COLLEAGUE')
  })

  test('writes all or nothing, and can start again', async ({ client, assert, cleanup }) => {
    const { id, send, ask, read, apply } = await setup(client)
    await send(GROUPS, `${PUPILS}\n${EMILE}\n`, GUARDIANS, 'Salle;Capacité\nZ101;30\n')
    const tables = ['people', 'accounts', 'groups', 'enrolments', 'guardianships', 'subjects']
    const count = async () => {
      const rows = await Promise.all(tables.map((table) => db.from(table)))
      return rows.map(({ length }) => length)
    }
    const before = await count()
    const stop = () => db.rawQuery('drop function if exists stop_import() cascade')
    cleanup(async () => void (await stop()))
    await db.rawQuery(
      `create function stop_import() returns trigger language plpgsql as
        'begin raise exception ''stopped''; end'`
    )
    await db.rawQuery(
      'create trigger stop_import before insert on rooms execute function stop_import()'
    )
    assert.isNull(await ask())
    const errors = await runJobs()
    assert.lengthOf(errors, 1)
    assert.deepEqual(await count(), before)
    const waiting = await read()
    assert.equal(waiting.state, 'applying')

    const job = new ApplyImportJob()
    job.$hydrate({ importId: id }, { jobId: 'x', name: 'ApplyImportJob', attempt: 1 } as any)
    await job.failed(errors[0])
    const failed = await read()
    assert.deepEqual([failed.state, failed.failure], ['ready', 'APPLY_FAILED'])
    await stop()
    assert.isNull(await apply())
    const done = await read()
    assert.deepEqual([done.state, done.failure], ['applied', null])
  })

  test('is written once when it is asked twice', async ({ client, assert }) => {
    const { browser, id, url, send, ask } = await setup(client)
    await send(GROUPS, `${PUPILS}\n${EMILE}\n`)
    assert.isNull(await ask())
    assert.equal(await ask(), 'E_IMPORT_BUSY')
    assert.equal(await codeOf(browser, 'DELETE', url), 'E_IMPORT_BUSY')
    const run = () => {
      const job = new ApplyImportJob()
      job.$hydrate({ importId: id }, { jobId: 'x', name: 'ApplyImportJob', attempt: 1 } as any)
      return job.handle()
    }
    await Promise.allSettled([run(), run()])
    await run()
    assert.lengthOf(await Person.query().where('lastName', 'Colin'), 1)
    assert.lengthOf(await Group.query().where('name', '2de Z'), 1)
  })

  test('forgets the answers about a file whose columns change', async ({ client, assert }) => {
    const { browser, url, send, decide, items, read } = await setup(client)
    await send(GROUPS, `${PUPILS}\nMartin;Léa;09/09/2011;2de Z;\n`)
    const [{ key, fileId }] = await items('?action=doubt')
    await decide({ decisions: [{ key, choice: 'skip' }] })
    assert.lengthOf(await db.from('import_decisions'), 1)
    const { files } = await read()
    const { kind, columns } = files.find((file: any) => file.id === fileId)
    const body = { kind, columns: columns.map((one: any) => one?.field ?? one) }
    assert.isNull(await codeOf(browser, 'PUT', `${url}/files/${fileId}/columns`, body))
    assert.isEmpty(await db.from('import_decisions'))
  })

  test('keeps the official numbers, and hides those of the staff', async ({ client, assert }) => {
    const { id, send, apply, items } = await setup(client)
    await send(
      GROUPS,
      'Nom;Prénom;Date de naissance;Classe;INE;Lieu de naissance\n' +
        'Colin;Émile;27/01/2011;2de Z;123456789ab;Lyon\n',
      'Nom;Prénom;NUMEN\nVidal;Inès;12A3456789BCD\n'
    )
    const [teacher] = await items('?subject=teacher')
    assert.equal(teacher.values.person.staffNumber, '••••••••••BCD')
    const preview = await db.from('import_items').where('import_id', id)
    assert.notInclude(JSON.stringify(preview), '12A3456789')
    assert.isNull(await apply())

    const emile = await find('Émile', 'Colin')
    assert.deepEqual([emile.nationalNumber, emile.birthPlace], ['123456789AB', 'Lyon'])
    const ines = await find('Inès', 'Vidal')
    assert.notInclude(ines.staffNumber!, '12A3456789BCD')
    assert.equal(openStaffNumber(ines), '12A3456789BCD')
  })

  test('keeps the files unreadable in the database', async ({ client, assert }) => {
    const { id, send } = await setup(client)
    await send(GROUPS, 'Nom;Prénom;NUMEN\nVidal;Inès;12A3456789BCD\n')
    const { rows } = await db.rawQuery(
      `select encode(content, 'escape') as content, examples::text as examples from import_files`
    )
    assert.isNotEmpty(rows)
    assert.notMatch(JSON.stringify(rows), /12A3456789BCD|Vidal/)
    const files = await ImportFile.query().where('import_id', id)
    const texts = files.map(({ content, examples }) => `${content.toString()}${examples.join()}`)
    assert.lengthOf(texts.join().match(/12A3456789BCD/g)!, 1)
  })

  test('hides the staff numbers in the examples of any column', async ({ client, assert }) => {
    const { id, url, send, read, browser } = await setup(client)
    await send('Nom;Prénom;NUMEN;Divers\nVidal;Inès;12A34567;12a 3456789 bcd\n')
    const seen = await browser.send('GET', url)
    assert.notMatch(seen.text(), /12A34567|12a 3456789/)
    const { files } = await read()
    assert.deepEqual(
      files[0].columns.map(({ examples }: { examples: string[] }) => examples[0]),
      ['Vidal', 'Inès', '••••••••••', '••••••••••bcd']
    )
    const stored = await ImportFile.query().where('import_id', id).firstOrFail()
    assert.notMatch(stored.examples.join(), /12A34567|12a 3456789/)
  })

  test('hides the staff numbers of a column that is recognized later', async ({
    client,
    assert,
  }) => {
    const { id, url, send, read, browser } = await setup(client)
    await send(
      'Nom;Prénom;Code;Divers;Prénoms\nVidal;Inès;12A34567;Mme Vidal 12-A-3456789-BCD;Anne-Charlotte\n'
    )
    const examplesOf = async () => {
      const { files } = await read()
      return files[0].columns.map(({ examples }: { examples: string[] }) => examples[0])
    }
    assert.deepEqual(await examplesOf(), [
      'Vidal',
      'Inès',
      '12A34567',
      '••••••••••',
      'Anne-Charlotte',
    ])
    const file = await ImportFile.query().where('import_id', id).firstOrFail()
    const columns = ['lastName', 'firstName', 'staffNumber', null, null]
    const body = { kind: 'teachers', columns }
    assert.isNull(await codeOf(browser, 'PUT', `${url}/files/${file.id}/columns`, body))
    assert.deepEqual(await examplesOf(), [
      'Vidal',
      'Inès',
      '••••••••••',
      '••••••••••',
      'Anne-Charlotte',
    ])
    await file.refresh()
    assert.notInclude(file.examples.join(), '12A34567')
  })

  test('counts the accesses that nobody has confirmed', async ({ client, assert }) => {
    const { send, decide, read } = await setup(client)
    const guardians = `${GUARDIANS}Colin;Max;Colin;Émile;27/01/2011;\n`
    await send(GROUPS, `${PUPILS}\n${EMILE}\n`, guardians)
    const before = await read()
    assert.sameDeepMembers(before.waitingAccesses, [
      { proposed: 'full', count: 1 },
      { proposed: 'follow', count: 1 },
      { proposed: null, count: 1 },
    ])
    await decide({ acceptAccess: 'full' })
    const after = await read()
    assert.sameDeepMembers(after.waitingAccesses, [
      { proposed: 'follow', count: 1 },
      { proposed: null, count: 1 },
    ])
  })

  test('forgets the answers when a file changes', async ({ client, assert }) => {
    const { id, url, send, decide, browser } = await setup(client)
    await send(GROUPS, `${PUPILS}\n${EMILE}\n`, GUARDIANS)
    assert.isNull(await decide({ acceptAccess: 'full' }))
    assert.isNotEmpty(await db.from('import_decisions').where('import_id', id))
    await browser.upload('POST', `${url}/files`, 'file', Buffer.from(TEACHERS), 'b.csv')
    assert.isEmpty(await db.from('import_decisions').where('import_id', id))
  })

  test('shows the examples of a file to whoever sent it only', async ({ client, assert }) => {
    const { url, send, browser } = await setup(client)
    await send(`${PUPILS}\n${EMILE}\n`)
    const mine = await dataOf(browser, 'GET', url)
    assert.include(JSON.stringify(mine.files), 'Colin')
    const { browser: colleague } = await signInStaff(client, 'management')
    const theirs = await dataOf(colleague, 'GET', url)
    assert.notInclude(JSON.stringify(theirs.files), 'Colin')
    assert.lengthOf(theirs.files[0].columns, mine.files[0].columns.length)
  })

  test('hides an unknown header from a colleague', async ({ client, assert }) => {
    const { url, browser } = await setup(client)
    const headersOf = (found: { files: { columns: { header: string }[] }[] }) =>
      found.files.map(({ columns }) => columns.map(({ header }) => header))
    for (const lines of ['Colin;Émile\nPetit;Nour\n', 'Nom;Prénom;Tante Zoé\nPetit;Nour;x\n']) {
      await browser.upload('POST', `${url}/files`, 'file', Buffer.from(lines), 'a.csv')
    }
    const expected = [
      ['Colin', 'Émile'],
      ['Nom', 'Prénom', 'Tante Zoé'],
    ]
    assert.sameDeepMembers(headersOf(await dataOf(browser, 'GET', url)), expected)
    const { browser: colleague } = await signInStaff(client, 'management')
    const seen = headersOf(await dataOf(colleague, 'GET', url))
    assert.sameDeepMembers(seen, [
      ['', ''],
      ['Nom', 'Prénom', ''],
    ])
  })

  test('hides a staff number in a file without headers', async ({ client, assert }) => {
    const { url, browser } = await setup(client)
    const lines = Buffer.from('Faure;Hélène;09A9912345XYZ\nVidal;Inès;12A3456789BCD\n')
    await browser.upload('POST', `${url}/files`, 'file', lines, 'a.csv')
    const seen = await browser.send('GET', url)
    assert.notMatch(seen.text(), /09A9912345|12A3456789/)
    const { rows } = await db.rawQuery('select headers::text as headers from import_files')
    assert.notMatch(JSON.stringify(rows), /Faure|09A9912345/)
  })

  test('gives a fingerprint that cannot be guessed without the key', ({ assert }) => {
    const plan = { items: [] } as unknown as ImportPlan
    const guess = createHash('sha256').update(JSON.stringify(plan)).digest('hex')
    assert.notEqual(fingerprintOf(plan), guess)
    assert.equal(fingerprintOf(plan), fingerprintOf(plan))
  })

  test('writes a whole school in a few seconds', async ({ client, assert }) => {
    const { send, decide, apply } = await setup(client)
    const letters = (index: number) =>
      [...String(index)].map((digit) => 'abcdefghij'[Number(digit)]).join('')
    const indexes = Array.from({ length: 1000 }, (_, index) => index)
    const pupils = indexes.map((i) => `Nom ${letters(i)};Lou;27/01/2011;2de Z;`)
    const guardians = indexes.map(
      (i) => `Nom ${letters(i)};Ana;Nom ${letters(i)};Lou;27/01/2011;Suivi`
    )
    await send(
      GROUPS,
      `${PUPILS}\n${pupils.join('\n')}`,
      `${GUARDIANS.split('\n')[0]}\n${guardians.join('\n')}`
    )
    await decide({ acceptAccess: 'follow' })
    const start = performance.now()
    assert.isNull(await apply())
    assert.isBelow(performance.now() - start, 10_000)
    assert.lengthOf(await Guardianship.query().where('access', 'follow'), 1000)
    const accounts = await Account.query().where('status', 'pending')
    assert.isAtLeast(accounts.length, 2000)
  }).timeout(30_000)
})
