import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import testUtils from '@adonisjs/core/services/test_utils'
import Absence from '#models/absence'
import AbsenceStatement from '#models/absence_statement'
import DataAccess from '#models/data_access'
import Enrolment from '#models/enrolment'
import Guardianship from '#models/guardianship'
import StoredFile from '#models/stored_file'
import { openFamily, SECRET } from '#tests/helpers/absent_pupil'
import type { TestBrowser } from '#tests/helpers/browser'
import { MONDAY } from '#tests/helpers/days'
import StaffRole from '#models/staff_role'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { at } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { withUploadSlot } from '#services/upload_slots'
import { signInAs } from '#tests/helpers/signed_in'

const DAY_AFTER = DateTime.fromISO(MONDAY).plus({ days: 2 }).toISODate()!
const PDF = Buffer.from('%PDF-1.7\nfictional')

test.group('Family | absences', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are justified by one parent, without telling the other who, why or how', async ({
    client,
    assert,
  }) => {
    const { mother, father, aunt, nina, say, childOf } = await openFamily(client)
    const before = await childOf(father)
    assert.deepInclude(before.absences[0], { state: 'none', reason: null })
    assert.isTrue(before.canJustify)
    assert.isNull(await say(mother))

    const own = await childOf(mother)
    assert.equal(own.absences[0].state, 'justified')
    assert.deepInclude(own.statements[0], { text: SECRET, canWithdraw: true })
    const pupil = await signInAs(client, nina.id)
    for (const browser of [father, aunt, pupil]) {
      const seen = await childOf(browser)
      assert.equal(seen.absences[0].state, 'justified')
      assert.isNull(seen.absences[0].reason)
      assert.deepEqual(seen.statements, [])
      const text = JSON.stringify(seen)
      for (const secret of [SECRET, 'Maladie', 'Anna']) assert.notInclude(text, secret)
    }
  })

  test('are only read by those who follow, and by the pupil', async ({ client, assert }) => {
    const { aunt, nina, say, childOf, teacher, lea } = await openFamily(client)
    const pupil = await signInAs(client, nina.id)
    for (const browser of [aunt, pupil]) {
      const { canJustify } = await childOf(browser)
      assert.isFalse(canJustify)
      assert.equal(await say(browser), 'E_RIGHT_MISSING')
    }
    assert.isNull(await say(teacher, {}, lea.id))
    assert.equal(await say(teacher), 'E_PUPIL_NOT_FOUND')
    assert.equal(await AbsenceStatement.query().then((rows) => rows.length), 1)
  })

  test('stop with the access of a parent, and with the school of the pupil', async ({
    client,
    assert,
  }) => {
    const { mother, father, anna, nina, say, childOf } = await openFamily(client)
    assert.isNull(await say(mother))
    const { statements } = await childOf(mother)
    const url = `/api/family/statements/${statements[0].id}`
    assert.equal(await codeOf(father, 'DELETE', url), 'E_STATEMENT_NOT_FOUND')
    await Guardianship.query().where('guardianId', anna.id).update({ access: 'none' })
    assert.equal(await codeOf(mother, 'DELETE', url), 'E_RIGHT_MISSING')
    await Enrolment.query().where('pupilId', nina.id).update({ endsOn: MONDAY })
    const later = { startsOn: DAY_AFTER, endsOn: DAY_AFTER }
    assert.equal(await say(father, later), 'E_PUPIL_NOT_FOUND')
  })

  test('can be told before, without making anybody absent', async ({ client, assert }) => {
    const { mother, father, nina, say, childOf, school, read } = await openFamily(client)
    const whole = { startsOn: MONDAY, startMinute: 0, endsOn: DAY_AFTER, endMinute: 1440 }
    assert.isNull(await say(mother, whole))
    assert.equal(await Absence.query().then((rows) => rows.length), 1)
    const { announced } = await childOf(father)
    assert.deepEqual(announced, [whole])
    const board = await dataOf(school.browser, 'GET', `/api/attendance/days/${MONDAY}`)
    assert.equal(board.absences[0].handling.familyState, 'justified')
    assert.deepEqual(
      board.announced.map((one: any) => one.pupil.id),
      [nina.id]
    )
    const { pupils } = await read()
    const told = Object.fromEntries(pupils.map((one: any) => [one.firstName, one.isAnnounced]))
    assert.deepEqual(told, { Léa: false, Nina: true })
    assert.notInclude(JSON.stringify(pupils), SECRET)
  })

  test('answer a question of the school, and nothing once it is decided', async ({
    client,
    assert,
  }) => {
    const { mother, aunt, say, childOf, stateOf, ownOf, decide, reason, absence } =
      await openFamily(client)
    assert.isNull(await say(mother))
    at('08:20')
    const question = { familyState: 'asked', familyMessage: 'Quel jour est-elle revenue ?' }
    assert.isNull(await decide(question))
    const asked = await childOf(mother)
    assert.deepInclude(asked.absences[0], { state: 'asked', message: question.familyMessage })
    assert.isNull(await pick(stateOf(aunt), ({ message }) => message))
    at('08:30')
    assert.isNull(await say(mother, { text: 'Ce matin' }))
    assert.equal(await pick(stateOf(mother), ({ state }) => state), 'justified')

    const accepted = { familyState: 'justified', schoolState: 'accepted', reasonId: reason.id }
    assert.isNull(await decide(accepted))
    const seen = await stateOf(aunt)
    assert.deepInclude(seen, { state: 'accepted', reason: 'Maladie' })
    assert.equal(await say(mother), 'E_ABSENCE_DECIDED')
    const statement = await ownOf(mother)
    assert.isFalse(statement.canWithdraw)
    const url = `/api/family/statements/${statement.id}`
    assert.equal(await codeOf(mother, 'DELETE', url), 'E_ABSENCE_DECIDED')
    await absence.refresh()
    assert.equal(absence.schoolState, 'accepted')
  })

  test('tell what was missed, and why the school refuses', async ({ client, assert }) => {
    const { mother, aunt, stateOf, decide, maths } = await openFamily(client)
    const message = 'Le bus est passé à l’heure ce jour-là.'
    assert.equal(
      await decide({ schoolState: 'accepted', familyMessage: message }),
      'VALIDATION_ERROR'
    )
    assert.isNull(await decide({ schoolState: 'refused', familyMessage: message }))
    const seen = await stateOf(mother)
    assert.deepInclude(seen, { state: 'refused', message })
    assert.deepEqual(
      seen.missed.map(({ id }: any) => id),
      [maths.id]
    )
    assert.isNull(await pick(stateOf(aunt), (one) => one.message))
    assert.isNull(await decide({ schoolState: 'open' }))
    assert.isNull(await pick(stateOf(mother), (one) => one.message))
  })

  test('make whoever was deciding read the absence again', async ({ client, assert }) => {
    const { mother, say, absence, school, reason, browser, nina } = await openFamily(client)
    const { id, version } = await absence.refresh()
    assert.isNull(await say(mother))
    const body = { absences: [{ id, version }], reasonId: reason.id }
    const code = await codeOf(school.browser, 'POST', '/api/absences/decisions', body)
    assert.equal(code, 'E_ABSENCE_CHANGED')

    const history = await dataOf(school.browser, 'GET', `/api/pupils/${nina.id}/attendance`)
    assert.equal(history.statements[0].text, SECRET)
    assert.equal(history.absences[0].handling.familyState, 'justified')

    await dataOf(browser, 'DELETE', `/api/absence-reasons/${reason.id}`)
    await reason.refresh()
    assert.isNotNull(reason.withdrawnAt)
    assert.equal(await say(mother), 'E_ABSENCE_REASON_REFUSED')
  })

  test('are not read by somebody of the school for their own family', async ({
    client,
    assert,
  }) => {
    const { anna, say, absence, ownOf } = await openFamily(client)
    await StaffRole.create({ personId: anna.id, role: 'school_life', startsOn: '2026-09-01' })
    const browser = await signInAs(client, anna.id)
    assert.isNull(await say(browser))
    const { id } = await ownOf(browser)
    for (const url of [
      `/api/absences/${absence.id}/statements`,
      `/api/absence-statements/${id}/file`,
    ])
      assert.equal(await codeOf(browser, 'GET', url), 'E_OWN_FAMILY')
  })

  test('refuse what makes no sense', async ({ client, assert }) => {
    const { mother, say, hidden } = await openFamily(client)
    assert.equal(await say(mother, { endMinute: 1 }), 'E_ABSENCE_PERIOD')
    assert.equal(await say(mother, { reasonId: null, text: null }), 'VALIDATION_ERROR')
    assert.equal(await say(mother, { endsOn: '2027-06-30' }), 'E_ABSENCE_PERIOD')
    assert.equal(await say(mother, { startsOn: '2020-03-08' }), 'E_ABSENCE_PERIOD')
    assert.equal(await say(mother, { reasonId: hidden.id }), 'E_ABSENCE_REASON_REFUSED')
    await hidden.merge({ isShownToFamily: true, isValid: false }).save()
    assert.equal(await say(mother, { reasonId: hidden.id }), 'E_ABSENCE_REASON_REFUSED')
    assert.equal(await say(mother, { reasonId: null, text: null }), 'VALIDATION_ERROR')
    const { reasons } = await dataOf(mother, 'GET', '/api/family/absence-reasons')
    assert.deepEqual(
      reasons.map(({ name }: any) => name),
      ['Maladie']
    )
  })
})

test.group('Family | side channels', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('do not tell a manager who is a parent that the other one has written', async ({
    client,
    assert,
  }) => {
    const { mother, bruno, anna, nina, say, browser } = await openFamily(client)
    assert.isNull(await say(mother))
    await StaffRole.create({ personId: bruno.id, role: 'management', startsOn: '2026-09-01' })
    const manager = await signInAs(client, bruno.id)
    const url = `/api/logs/accesses?personId=${nina.id}&action=absence.justify`
    assert.isEmpty(await pick(dataOf(manager, 'GET', url), ({ accesses }) => accesses))
    const { accesses } = await dataOf(browser, 'GET', url)
    assert.equal(accesses[0].person.id, anna.id)
  })

  test('hide the announced hours of their own family from the staff, and the other days', async ({
    client,
    assert,
  }) => {
    const { mother, bruno, say, school } = await openFamily(client)
    const long = { startMinute: 600, endsOn: DAY_AFTER, endMinute: 700 }
    assert.isNull(await say(mother, long))
    const read = (browser: TestBrowser) =>
      pick(dataOf(browser, 'GET', `/api/attendance/days/${MONDAY}`), (board) => board.announced)
    const [shown] = await read(school.browser)
    assert.deepEqual(shown.hours, [{ startMinute: 600, endMinute: 1440 }])
    await StaffRole.create({ personId: bruno.id, role: 'school_life', startsOn: '2026-09-01' })
    assert.isEmpty(await read(await signInAs(client, bruno.id)))
  })
})

test.group('Family | documents', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('open for their author and the school only', async ({ client, assert }) => {
    const { mother, father, say, ownOf, school, teacher, absence } = await openFamily(client)
    assert.isNull(await say(mother))
    const { id } = await ownOf(mother)
    const own = `/api/family/statements/${id}/file`
    const send = async (browser: TestBrowser, content: Buffer) => {
      const response = await browser.upload('PUT', own, 'file', content, 'mot <b>.html')
      return response.body().error?.code ?? null
    }
    const large = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)])
    assert.equal(await send(mother, large), 'E_DOCUMENT_SIZE')
    assert.equal(await send(father, PDF), 'E_STATEMENT_NOT_FOUND')
    assert.equal(await send(mother, Buffer.from('<html>')), 'E_DOCUMENT_KIND')
    assert.isNull(await send(mother, PDF))
    assert.equal(await send(mother, PDF), 'E_DOCUMENT_KNOWN')

    const answer = await mother.send('GET', own)
    answer.assertStatus(200)
    const headers = answer.headers()
    assert.equal(headers['content-type'], 'application/pdf')
    assert.equal(headers['content-disposition'], 'attachment; filename="justificatif.pdf"')
    assert.equal(headers['cache-control'], 'private, no-store')
    assert.equal(headers['x-content-type-options'], 'nosniff')
    assert.equal(await codeOf(father, 'GET', own), 'E_STATEMENT_NOT_FOUND')

    const list = `/api/absences/${absence.id}/statements`
    const { statements } = await dataOf(school.browser, 'GET', list)
    assert.deepInclude(statements[0], { text: SECRET, reason: 'Maladie' })
    assert.equal(statements[0].author.firstName, 'Anna')
    assert.isTrue(statements[0].hasFile)
    const forSchool = `/api/absence-statements/${id}/file`
    const opened = await school.browser.send('GET', forSchool)
    opened.assertStatus(200)
    for (const url of [list, forSchool])
      for (const browser of [teacher, father, mother])
        assert.equal(await codeOf(browser, 'GET', url), 'E_RIGHT_MISSING')
    const lines = await DataAccess.query().where({ action: 'attendance.handle', isChange: false })
    assert.isAtLeast(lines.length, 2)
  })

  test('answer a question by themselves', async ({ client, assert }) => {
    const { mother, say, stateOf, ownOf, decide } = await openFamily(client)
    assert.isNull(await say(mother))
    at('08:20')
    assert.isNull(await decide({ familyState: 'asked', familyMessage: 'Un justificatif ?' }))
    at('08:30')
    const { id } = await ownOf(mother)
    await mother.upload('PUT', `/api/family/statements/${id}/file`, 'file', PDF, 'mot.pdf')
    assert.equal(await pick(stateOf(mother), ({ state }) => state), 'justified')
  })

  test('are received a few at a time, and only for a message of the person', async ({
    client,
    assert,
  }) => {
    const { mother, father, say, ownOf } = await openFamily(client)
    assert.isNull(await say(mother))
    const { id } = await ownOf(mother)
    const url = `/api/family/statements/${id}/file`
    const refused = await father.upload('PUT', url, 'file', PDF, 'mot.pdf')
    refused.assertStatus(404)
    const release = Promise.withResolvers<void>()
    const others = ['a', 'b', 'c', 'd'].map((name) => withUploadSlot(name, () => release.promise))
    const busy = await mother.upload('PUT', url, 'file', PDF, 'mot.pdf')
    busy.assertStatus(429)
    release.resolve()
    await Promise.all(others)
    const accepted = await mother.upload('PUT', url, 'file', PDF, 'mot.pdf')
    accepted.assertStatus(200)
    const file = await StoredFile.firstOrFail()
    assert.isNull(file.deletedAt)
  })

  test('go away with their message', async ({ client, assert }) => {
    const { mother, say, stateOf, ownOf } = await openFamily(client)
    assert.isNull(await say(mother))
    const { id } = await ownOf(mother)
    await mother.upload('PUT', `/api/family/statements/${id}/file`, 'file', PDF, 'mot.pdf')
    assert.isNull(await codeOf(mother, 'DELETE', `/api/family/statements/${id}`))
    assert.equal(await pick(stateOf(mother), ({ state }) => state), 'none')
    const file = await StoredFile.firstOrFail()
    assert.isNotNull(file.deletedAt)
  })
})
