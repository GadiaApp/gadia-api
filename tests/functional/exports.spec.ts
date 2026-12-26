import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import DataAccess from '#models/data_access'
import Person from '#models/person'
import Session from '#models/session'
import RightSettings from '#services/right_settings'
import type { TestBrowser } from '#tests/helpers/browser'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const EVERYTHING = 'contacts=1&guardians=1&nationalNumber=1'

/**
 * Reads a file as lines of named cells
 */
async function linesOf(browser: TestBrowser, url: string) {
  const { fileName, content } = await dataOf(browser, 'GET', url)
  const [headers, ...rows] = (content as string)
    .slice(1)
    .trimEnd()
    .split('\r\n')
    .map((line) => line.slice(1, -1).split('";"'))
  const lines = rows.map((row) =>
    Object.fromEntries(headers.map((header, index) => [header, row[index]]))
  )
  const lineOf = (lastName: string, firstName: string) =>
    lines.find((line) => line['Nom'] === lastName && line['Prénom'] === firstName)!
  return { fileName, headers, lines, lineOf }
}

/**
 * Nina lives with her father Rémi. Léa has a confidential mother.
 */
async function setup(client: ApiClient) {
  const school = await createFamilies()
  const contact = (name: string) => ({
    contactEmail: `${name}@example.test`,
    phone: '+33639980000',
    postalAddress: `1 rue ${name}`,
  })
  await Person.query()
    .where({ id: school.pupilOfMartin.id })
    .update({ ...contact('nina'), nationalNumber: '123456789AB' })
  await Person.query().where({ id: school.remi.id }).update(contact('remi'))
  await Person.query()
    .where({ id: school.martin.id })
    .update({ ...contact('claire'), isContactConfidential: true })
  await Person.query().where({ id: school.lea.id }).update(contact('lea'))
  return {
    ...school,
    management: await signInStaff(client, 'management'),
    cpe: await signInStaff(client, 'school_life', [school.classB.levelId!]),
    admin: await signInStaff(client, 'admin'),
    classUrl: `/api/groups/${school.classB.id}/export`,
  }
}

test.group('Exports | pupils of a class', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('only give the columns of the page, unless asked', async ({ client, assert }) => {
    const { management, classUrl } = await setup(client)
    const { fileName, headers, lines } = await linesOf(management.browser, classUrl)
    assert.equal(fileName, '2de-B-2026-10-01.csv')
    assert.deepEqual(headers, ['Nom', 'Prénom', 'Groupes', 'Arrivée', 'Départ'])
    assert.lengthOf(lines, 2)
  })

  test('give the contacts and the number to the school life', async ({ client, assert }) => {
    const { cpe, classUrl } = await setup(client)
    const { lineOf } = await linesOf(cpe.browser, `${classUrl}?${EVERYTHING}`)
    assert.containsSubset(lineOf('Roussel', 'Nina'), {
      'INE': '123456789AB',
      'Téléphone': '06 39 98 00 00',
      'E-mail': 'nina@example.test',
      'Responsable 1': 'Roussel Rémi',
      'Adresse 1': '1 rue remi',
    })
  })

  test('never write a confidential address', async ({ client, assert }) => {
    const { management, classUrl } = await setup(client)
    const { content } = await dataOf(management.browser, 'GET', `${classUrl}?${EVERYTHING}`)
    assert.include(content, 'Martin Claire')
    assert.notInclude(content, 'claire@example.test')
    assert.notInclude(content, '1 rue claire')
    assert.notInclude(content, '1 rue lea')
    assert.include(content, 'Confidentiel')
  })

  test('never write it through the rest of the family', async ({ client, assert }) => {
    const { management, cpe, lea, martin, marc, classUrl } = await setup(client)
    const home = { postalAddress: '9 rue Secrète', phone: '+33639984444' }
    await Person.query().where({ id: marc.id }).update(home)
    const urls = [`${classUrl}?${EVERYTHING}`, '/api/people/export?contacts=1']
    const check = async () => {
      for (const url of urls) {
        for (const { browser } of [management, cpe]) {
          const { content } = await dataOf(browser, 'GET', url)
          assert.notInclude(content, '9 rue Secrète')
          assert.include(content, '06 39 98 44 44')
        }
      }
    }
    await check()
    await Person.query().where({ id: martin.id }).update({ isContactConfidential: false })
    await Person.query().where({ id: lea.id }).update({ isContactConfidential: true })
    await check()
  })

  test('never write the address that the reader hides', async ({ client, assert }) => {
    const { martin, classUrl } = await setup(client)
    const browser = await signInAs(client, martin.id)
    const { lineOf } = await linesOf(browser, `${classUrl}?contacts=1`)
    assert.equal(lineOf('Martin', 'Léa')['Adresse'], 'Confidentiel')
  })

  test('leave out a guardian whose access has not started', async ({ client, assert }) => {
    const { management, pupilOfMartin, marc, classUrl } = await setup(client)
    await addGuardian(marc, pupilOfMartin, 'full', { startsOn: '2027-03-01' })
    const { lineOf } = await linesOf(management.browser, `${classUrl}?guardians=1`)
    assert.equal(lineOf('Roussel', 'Nina')['Responsable 2'], '')
  })

  test('leave out what a teacher or an administrator cannot read', async ({ client, assert }) => {
    const { admin, martin, classUrl } = await setup(client)
    const teacher = await signInAs(client, martin.id)
    for (const browser of [admin.browser, teacher]) {
      const { headers, lineOf } = await linesOf(browser, `${classUrl}?${EVERYTHING}`)
      const nina = lineOf('Roussel', 'Nina')
      assert.deepEqual([nina['INE'], nina['Téléphone'], nina['Adresse']], ['', '', ''])
      assert.notInclude(headers, 'Responsable 1')
    }
  })

  test('hide from someone the address of their own family', async ({ client, assert }) => {
    const { martin, marc, classUrl } = await setup(client)
    await new RightSettings().set('teacher.pupil.guardians', true)
    const teacher = await signInAs(client, martin.id)
    await Person.query().where({ id: marc.id }).update({ phone: '+33639981111' })
    const { lineOf } = await linesOf(teacher, `${classUrl}?${EVERYTHING}`)
    const lea = lineOf('Martin', 'Léa')
    assert.equal(lea['Responsable 2'], 'Martin Marc')
    assert.equal(lea['Téléphone 2'], 'Masqué')
    assert.equal(lineOf('Roussel', 'Nina')['Téléphone 1'], '06 39 98 00 00')
  })

  test('leave out a guardian who lost their access', async ({ client, assert }) => {
    const { management, pupilOfMartin, marc, classUrl } = await setup(client)
    await addGuardian(marc, pupilOfMartin, 'none')
    const { lineOf } = await linesOf(management.browser, `${classUrl}?guardians=1`)
    const nina = lineOf('Roussel', 'Nina')
    assert.deepEqual([nina['Responsable 1'], nina['Responsable 2']], ['Roussel Rémi', ''])
  })

  test('refuse a class out of reach, and those who see no class', async ({ client, assert }) => {
    const { cpe, classOfPaul, marc, lea, classUrl } = await setup(client)
    const url = `/api/groups/${classOfPaul.id}/export`
    assert.equal(await codeOf(cpe.browser, 'GET', url), 'E_GROUP_NOT_FOUND')
    for (const { id } of [marc, lea]) {
      const browser = await signInAs(client, id)
      assert.equal(await codeOf(browser, 'GET', classUrl), 'E_GROUP_NOT_FOUND')
    }
  })

  test('need a recent proof only for the added columns', async ({ client, assert }) => {
    const { management, classUrl } = await setup(client)
    await Session.query().update({ provedAt: null })
    await DataAccess.query().delete()
    assert.equal(
      await codeOf(management.browser, 'GET', `${classUrl}?contacts=1`),
      'E_PROOF_REQUIRED'
    )
    assert.lengthOf(await listAccesses(), 0)
    assert.isNull(await codeOf(management.browser, 'GET', classUrl))
  })

  test('leave in the log the number of lines, and no name', async ({ client, assert }) => {
    const { management, classB, classUrl } = await setup(client)
    await dataOf(management.browser, 'GET', `${classUrl}?${EVERYTHING}`)
    const rows = await DataAccess.query().orderBy('action')
    assert.deepEqual(
      rows.map((row) => [row.action, row.targetKind, row.targetId, row.exportedRows]),
      ['pupil.guardians', 'pupil.identity', 'pupil.record'].map((action) => [
        action,
        'group',
        classB.id,
        2,
      ])
    )
    const { accesses } = await dataOf(management.browser, 'GET', '/api/logs/accesses')
    assert.equal(accesses.at(-1).exportedRows, 2)
  })
})

test.group('Exports | people', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('follow the filters of the page', async ({ client, assert }) => {
    const { management, classB } = await setup(client)
    const all = await linesOf(management.browser, '/api/people/export')
    const pupils = await linesOf(
      management.browser,
      `/api/people/export?kind=pupil&groupId=${classB.id}`
    )
    assert.isAbove(all.lines.length, 4)
    assert.sameMembers(
      pupils.lines.map((line) => line['Prénom']),
      ['Léa', 'Nina']
    )
    assert.deepEqual(all.headers, ['Nom', 'Prénom', 'Type', 'Classe ou fonction', 'Compte'])
    assert.equal(pupils.lineOf('Roussel', 'Nina')['Classe ou fonction'], '2de B')
  })

  test('are not cut at the first page', async ({ client, assert }) => {
    const { management, admin } = await setup(client)
    await Person.createMany(
      Array.from({ length: 60 }, (_, index) => ({ firstName: `P${index}`, lastName: 'Foule' }))
    )
    const { lines } = await linesOf(admin.browser, '/api/people/export?search=foule')
    assert.lengthOf(lines, 60)
    const seen = await linesOf(management.browser, '/api/people/export?search=foule')
    assert.lengthOf(seen.lines, 0)
  })

  test('give the contacts of pupils and guardians only', async ({ client, assert }) => {
    const { management, cpe, marc } = await setup(client)
    await Person.query().where({ id: cpe.person.id }).update({ phone: '+33639982222' })
    await Person.query().where({ id: marc.id }).update({ phone: '+33639983333' })
    const url = '/api/people/export?contacts=1&nationalNumber=1'
    const { lineOf } = await linesOf(management.browser, url)
    assert.equal(lineOf('Roussel', 'Rémi')['Adresse'], '1 rue remi')
    assert.equal(lineOf('Roussel', 'Nina')['INE'], '123456789AB')
    assert.equal(lineOf('Martin', 'Claire')['Adresse'], 'Confidentiel')
    assert.equal(lineOf('Martin', 'Léa')['Adresse'], 'Confidentiel')
    const { content } = await dataOf(management.browser, 'GET', url)
    assert.notInclude(content, '06 39 98 22 22')
  })

  test('give no contact to an administrator', async ({ client, assert }) => {
    const { admin } = await setup(client)
    const { content } = await dataOf(admin.browser, 'GET', '/api/people/export?contacts=1')
    assert.notInclude(content, 'example.test')
    assert.notInclude(content, '1 rue')
  })

  test('keep a school life within its levels', async ({ client, assert }) => {
    const { cpe, classOfPaul } = await setup(client)
    const { lines } = await linesOf(cpe.browser, '/api/people/export?contacts=1')
    assert.notInclude(
      lines.map((line) => line['Prénom']),
      'Oscar'
    )
    const url = `/api/people/export?groupId=${classOfPaul.id}`
    assert.equal(await codeOf(cpe.browser, 'GET', url), 'E_GROUP_NOT_FOUND')
  })

  test('name the lender in the log', async ({ client, assert }) => {
    const { management, admin } = await setup(client)
    await lendRights(management.person.id, admin.person.id, 'pupil.record')
    await DataAccess.query().delete()
    await dataOf(admin.browser, 'GET', '/api/people/export?contacts=1')
    const rows = await DataAccess.query().orderBy('action')
    assert.deepEqual(
      rows.map(({ action, lentBy }) => [action, lentBy]),
      [
        ['family_account.manage', null],
        ['pupil.record', management.person.id],
      ]
    )
  })

  test('refuse a teacher', async ({ client, assert }) => {
    const { martin } = await setup(client)
    const teacher = await signInAs(client, martin.id)
    assert.equal(await codeOf(teacher, 'GET', '/api/people/export'), 'E_RIGHT_MISSING')
  })
})

test.group('Exports | courses', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('name the present teachers, for the management only', async ({ client, assert }) => {
    const { management, cpe, classB } = await setup(client)
    const url = `/api/years/${classB.schoolYearId}/courses/export`
    const { lines } = await linesOf(management.browser, url)
    assert.deepEqual(lines, [
      {
        'Matière': 'Mathématiques',
        'Classes et groupes': '2de B',
        'Durée par semaine': '',
        'Professeurs': 'Claire Martin',
      },
    ])
    assert.equal(await codeOf(cpe.browser, 'GET', url), 'E_RIGHT_MISSING')
  })
})
