import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import type { ApiClient } from '@japa/api-client'
import DataAccess from '#models/data_access'
import Guardianship from '#models/guardianship'
import Letter from '#models/letter'
import LetterTemplate from '#models/letter_template'
import type { LetterKind } from '#contracts/letters'
import { openFamily } from '#tests/helpers/absent_pupil'
import type { TestBrowser } from '#tests/helpers/browser'
import { addGuardian, signInStaff } from '#tests/helpers/family'
import { openRecords, REASON } from '#tests/helpers/pupil_records'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { at, separateLevels } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession } from '#tests/helpers/signed_in'

const LETTERS = '/api/letters'
const TEMPLATES = '/api/letter-templates'
const REMINDERS = '/api/absences/to-remind'
const HOME = '3 rue des Lilas\n25000 Besançon'

const BODIES: Record<LetterKind, string> = {
  absences: 'Bonjour,\n\n{absences}\n\nLa vie scolaire',
  threshold: '{élève} : {demi-journées} en {mois}',
  summons: '{jour} à {heure}, {lieu}',
  measure: '{mesure} : {motif}',
}

const createTemplate = (kind: LetterKind) =>
  LetterTemplate.create({
    kind,
    name: `Modèle ${kind}`,
    subject: '{élève}, {classe}',
    body: BODIES[kind],
  })

/**
 * Nina is away. Her parents live at the same place, and the school life writes to them.
 */
async function openLetters(client: ApiClient) {
  const family = await openFamily(client)
  const { anna, bruno, absence, school, nina } = family
  for (const person of [anna, bruno]) await person.merge({ postalAddress: HOME }).save()
  const template = await createTemplate('absences')
  const { browser } = school
  const requestOf = async (values: object = {}) => {
    const { id, version } = await absence.refresh()
    return { templateId: template.id, absences: [{ id, version }], ...values }
  }
  const preview = async (values: object = {}) =>
    dataOf(browser, 'POST', `${LETTERS}/preview`, await requestOf(values))
  const make = async (values: object = {}, sender: TestBrowser = browser) =>
    sender.send('POST', LETTERS, {
      ...(await requestOf()),
      recipients: [anna.id, bruno.id],
      ...values,
    })
  const letterOf = async () => Letter.findByOrFail('pupilId', nina.id)
  const management = family.browser
  return { ...family, browser, management, template, requestOf, preview, make, letterOf }
}

const codeFrom = (response: { body(): any }) => response.body().error?.code ?? null

const dataFrom = (response: { body(): any }) => response.body().data

test.group('Letters | about a measure', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('says what was decided, once the family can read it', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { schoolLife, prepare, pronounce, lastMeasure, anna, bruno } = day
    const template = await createTemplate('measure')
    await prepare({ type: 'reprimand' })
    const { id: measureId } = await lastMeasure()
    const request = { templateId: template.id, measureId }
    const preview = () => codeOf(schoolLife, 'POST', `${LETTERS}/preview`, request)
    assert.equal(await preview(), 'E_MEASURE_STATE')
    await pronounce()
    const { letters } = await dataOf(schoolLife, 'POST', `${LETTERS}/preview`, request)
    assert.include(JSON.stringify(letters[0].blocks), `Blâme : ${REASON}`)
    const recipients = [anna.id, bruno.id]
    const made = await schoolLife.send('POST', LETTERS, { ...request, recipients })
    assert.isNull(codeFrom(made))
    const written = await Letter.all()
    assert.isNotEmpty(written)
    for (const letter of written) assert.equal(letter.measureId, measureId)
    const print = () => schoolLife.send('GET', `${LETTERS}/${written[0].id}/file`)
    const printed = await print()
    assert.equal(printed.status(), 200)
    await day.act('/cancellation', {}, day.manager)
    assert.equal(codeFrom(await print()), 'E_MEASURE_STATE')
    const missing = { templateId: template.id }
    assert.equal(
      await codeOf(schoolLife, 'POST', `${LETTERS}/preview`, missing),
      'E_LETTER_INCOMPLETE'
    )
  })
})

test.group('Letters | making', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('writes once to parents who live together, without any reason', async ({
    client,
    assert,
  }) => {
    const day = await openLetters(client)
    assert.isNull(await day.say(day.mother))
    const { letters, withoutRecipient } = await day.preview()
    assert.isEmpty(withoutRecipient)
    assert.lengthOf(letters, 1)
    assert.deepEqual(
      letters[0].recipients.map(({ name }: any) => name),
      ['Bruno Petit', 'Anna Roux']
    )
    assert.isNull(letters[0].missingAddress)
    assert.match(letters[0].blocks[1].items[0], /^lundi 5 octobre 2026, de 8\sh\s00 à 8\sh\s55$/)
    assert.notInclude(JSON.stringify(letters), 'Lilas')
    assert.isNull(await Letter.first())

    const { batchId } = dataFrom(await day.make())
    const letter = await day.letterOf()
    assert.equal(letter.batchId, batchId)
    assert.deepEqual(letter.content.address, ['3 rue des Lilas', '25000 Besançon'])
    assert.notInclude(JSON.stringify(letter.content), 'Maladie')
    const line = await DataAccess.query()
      .where({ targetId: day.nina.id, isChange: true, action: 'attendance.handle' })
      .first()
    assert.exists(line)
  })

  test('refuses to write twice the same thing, or to somebody who was not read', async ({
    client,
    assert,
  }) => {
    const day = await openLetters(client)
    const request = await day.requestOf()
    assert.isNull(codeFrom(await day.make(request)))
    assert.equal(codeFrom(await day.make(request)), 'E_ABSENCE_CHANGED')
    await Guardianship.query().where('guardianId', day.bruno.id).update({ access: 'none' })
    assert.equal(codeFrom(await day.make()), 'E_RECIPIENTS_CHANGED')
    assert.lengthOf(await Letter.all(), 1)
  })

  test('never keeps nor shows a hidden address', async ({ client, assert }) => {
    const day = await openLetters(client)
    await day.anna.merge({ isContactConfidential: true }).save()
    const { letters } = await day.preview()
    assert.deepEqual(
      letters.map((one: any) => one.missingAddress),
      ['hidden', 'hidden']
    )
    await day.make()
    assert.notInclude(JSON.stringify(await Letter.all()), 'Lilas')
  })

  test('names the pupils whom nobody can receive a letter for', async ({ client, assert }) => {
    const day = await openLetters(client)
    await Guardianship.query().where('pupilId', day.nina.id).delete()
    const { letters, withoutRecipient } = await day.preview()
    assert.isEmpty(letters)
    assert.equal(withoutRecipient[0].id, day.nina.id)
  })

  test('writes about a threshold and invites, only when nothing is missing', async ({
    client,
    assert,
  }) => {
    const day = await openLetters(client)
    const pupilIds = [day.nina.id]
    const ask = (values: object) =>
      codeOf(day.browser, 'POST', `${LETTERS}/preview`, { pupilIds, ...values })
    const threshold = await createTemplate('threshold')
    const summons = await createTemplate('summons')
    assert.equal(await ask({ templateId: threshold.id }), 'E_LETTER_INCOMPLETE')
    assert.equal(await ask({ templateId: summons.id, month: '2026-10' }), 'E_LETTER_INCOMPLETE')
    assert.equal(await ask({ templateId: day.template.id }), 'E_LETTER_INCOMPLETE')

    const textOf = async (values: object) => {
      const { letters } = await dataOf(day.browser, 'POST', `${LETTERS}/preview`, {
        ...{ pupilIds, ...values },
      })
      return letters[0].blocks[0].text.replace(/\s/g, ' ')
    }
    assert.match(
      await textOf({ templateId: threshold.id, month: '2026-10' }),
      /demi-journée en octobre 2026$/
    )
    const meeting = { day: '2026-10-12', minute: 990, place: 'bureau de la vie scolaire' }
    assert.equal(
      await textOf({ templateId: summons.id, meeting }),
      'lundi 12 octobre 2026 à 16 h 30, bureau de la vie scolaire'
    )
  })
})

test.group('Letters | rights', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('stay with those who handle the absences of the pupil', async ({ client, assert }) => {
    const day = await openLetters(client)
    await day.make()
    const letter = await day.letterOf()
    const file = `${LETTERS}/${letter.id}/file`
    for (const browser of [day.teacher, day.mother]) {
      assert.equal(await codeOf(browser, 'GET', file), 'E_RIGHT_MISSING')
      assert.equal(await codeOf(browser, 'GET', REMINDERS), 'E_RIGHT_MISSING')
      assert.equal(codeFrom(await day.make({}, browser)), 'E_RIGHT_MISSING')
    }
    const { first } = await separateLevels(day)
    const other = await signInStaff(client, 'school_life', [first.id])
    assert.equal(await codeOf(other.browser, 'GET', file), 'E_LETTER_NOT_FOUND')
    assert.equal(
      await codeOf(day.browser, 'GET', `${LETTERS}/${randomUUID()}/file`),
      'E_LETTER_NOT_FOUND'
    )
  })

  test('are not used for a family of their own', async ({ client, assert }) => {
    const day = await openLetters(client)
    await day.make()
    const letter = await day.letterOf()
    await addGuardian(day.school.person, day.nina, 'follow')
    assert.equal(codeFrom(await day.make()), 'E_OWN_FAMILY')
    assert.equal(await codeOf(day.browser, 'GET', `${LETTERS}/${letter.id}/file`), 'E_OWN_FAMILY')
  })

  test('let the management alone change the texts', async ({ client, assert }) => {
    const day = await openLetters(client)
    const values = { kind: 'absences', name: 'Autre', subject: 'Objet', body: 'Texte {élève}' }
    assert.equal(await codeOf(day.browser, 'POST', TEMPLATES, values), 'E_RIGHT_MISSING')
    const send = (body: object) => codeOf(day.management, 'POST', TEMPLATES, body)
    assert.isNull(await send(values))
    assert.equal(await send(values), 'E_NAME_TAKEN')
    assert.equal(await send({ ...values, body: '{motif}' }), 'VALIDATION_ERROR')
    assert.equal(await send({ ...values, name: 'Trois', body: '{jour}' }), 'VALIDATION_ERROR')
    const { templates } = await dataOf(day.browser, 'GET', TEMPLATES)
    const { id } = templates.find(({ name }: any) => name === 'Autre')
    const change = { ...values, name: 'Autre nom' }
    assert.isNull(await codeOf(day.management, 'PUT', `${TEMPLATES}/${id}`, change))
    assert.isNull(await codeOf(day.management, 'DELETE', `${TEMPLATES}/${id}`))
    assert.isNull(await LetterTemplate.find(id))
    const long = { letterhead: 'a\n'.repeat(7) + 'b' }
    assert.equal(await codeOf(day.management, 'PUT', '/api/letterhead', long), 'VALIDATION_ERROR')
  })
})

test.group('Letters | reminders', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('come some days after the last warning, until the family answers', async ({
    client,
    assert,
  }) => {
    const day = await openLetters(client)
    const waiting = async (on: string) => {
      at('09:00', on)
      await renewSession(client, day.browser, day.school.person.id)
      const { total } = await dataOf(day.browser, 'GET', REMINDERS)
      return total
    }
    assert.equal(await waiting('2026-10-14'), 0)
    at('08:10', '2026-10-05')
    await renewSession(client, day.browser, day.school.person.id)
    await day.make()
    assert.equal(await waiting('2026-10-12'), 0)
    assert.equal(await waiting('2026-10-14'), 1)
    await day.make()
    assert.equal(await waiting('2026-10-15'), 0)
    assert.equal(await waiting('2026-10-23'), 1)
    await renewSession(client, day.mother, day.anna.id)
    assert.isNull(await day.say(day.mother))
    assert.equal(await waiting('2026-10-23'), 0)
  })
})

test.group('Letters | print', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('makes a PDF, whatever the texts hold', async ({ client, assert }) => {
    const day = await openLetters(client)
    for (const firstName of ['#read("/etc/passwd") $x$ *a* \\ "', '你好 😀']) {
      await day.nina.merge({ firstName }).save()
      const { batchId } = dataFrom(await day.make())
      const response = await day.browser.send('GET', `/api/letter-batches/${batchId}/file`)
      response.assertStatus(200)
      response.assertHeader('content-type', 'application/pdf')
      response.assertHeader('cache-control', 'private, no-store')
      assert.isTrue(Buffer.from(response.body()).toString('latin1').startsWith('%PDF-'))
    }
    const { letters } = await dataOf(day.browser, 'GET', `/api/pupils/${day.nina.id}/attendance`)
    assert.deepInclude(letters[0], { name: 'Modèle absences' })
  })
})
