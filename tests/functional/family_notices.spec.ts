import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import type { ApiClient } from '@japa/api-client'
import Absence from '#models/absence'
import Account from '#models/account'
import DataAccess from '#models/data_access'
import SendFamilyNoticeJob from '#jobs/send_family_notice_job'
import Guardianship from '#models/guardianship'
import Person from '#models/person'
import { openFamily } from '#tests/helpers/absent_pupil'
import type { TestBrowser } from '#tests/helpers/browser'
import { addGuardian } from '#tests/helpers/family'
import { listJobs, runJobs } from '#tests/helpers/jobs'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { at, entry, finish, sending } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession } from '#tests/helpers/signed_in'
import { useMail } from '#tests/helpers/smtp_server'

const NOTICES = '/api/absences/notices'
const PREVIEW = `${NOTICES}/preview`

const giveEmail = (person: Person, recoveryEmail: string) =>
  Account.query()
    .where('personId', person.id)
    .update({ recoveryEmail, recoveryEmailVerifiedAt: new Date() })

type Jobs = Awaited<ReturnType<typeof listJobs>>

const listNotices = () =>
  pick(listJobs(), (jobs: Jobs) => jobs.filter(({ name }) => name === 'SendFamilyNoticeJob'))

/**
 * Both parents can be reached, and the aunt who only follows has an address too
 */
async function openNotices(client: ApiClient) {
  const family = await openFamily(client)
  const { anna, bruno, absence } = family
  await giveEmail(anna, 'anna@mail.example')
  await giveEmail(bruno, 'bruno@mail.example')
  const aunt = await Person.findByOrFail('firstName', 'Carla')
  await giveEmail(aunt, 'carla@mail.example')
  const seenOf = async (rows: Absence[]) => {
    for (const row of rows) await row.refresh()
    return { absences: rows.map(({ id, version }) => ({ id, version })) }
  }
  const preview = async (browser: TestBrowser = family.school.browser, rows = [absence]) =>
    dataOf(browser, 'POST', PREVIEW, await seenOf(rows))
  const warn = async (rows = [absence], browser = family.school.browser, added: string[] = []) => {
    const { recipients } = await preview(undefined, rows)
    const ids = recipients.map(({ id }: any) => id)
    return codeOf(browser, 'POST', NOTICES, {
      ...(await seenOf(rows)),
      recipients: [...ids, ...added],
    })
  }
  return { ...family, preview, warn }
}

test.group('Family | notices', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('tell first who will be warned, and never an address', async ({
    client,
    assert,
    cleanup,
  }) => {
    await useMail(cleanup)
    const { preview, bruno } = await openNotices(client)
    await Account.query()
      .where('personId', bruno.id)
      .update({ recoveryEmail: null, recoveryEmailVerifiedAt: null })
    const shown = await preview()
    assert.deepEqual(
      shown.recipients.map(({ firstName, isMailed }: any) => [firstName, isMailed]),
      [
        ['Bruno', false],
        ['Anna', true],
      ]
    )
    assert.deepInclude(shown, { sentAt: null, alreadyWarned: 0, withoutRecipient: [] })
    assert.notInclude(JSON.stringify(shown), '@')
    assert.isEmpty(await listNotices())
  })

  test('send a mail that names nobody, once for each person', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { messages } = await useMail(cleanup)
    const { warn, absence, anna, lea, teacher, maths, nina, school } = await openNotices(client)
    await addGuardian(anna, lea)
    const list = [entry(nina.id, 'absent', { seen: 1 }), entry(lea.id, 'absent', { seen: 1 })]
    await finish(teacher, maths.id, sending(list))
    const other = await Absence.findByOrFail('pupilId', lea.id)
    assert.isNull(await warn([absence, other]))
    const jobs = await listNotices()
    assert.isFalse(jobs.some(({ text }) => text.includes('@')))
    assert.isEmpty(await runJobs())
    assert.sameMembers(
      messages.map(({ to }) => to[0]),
      ['anna@mail.example', 'bruno@mail.example']
    )
    for (const { subject, text } of messages) {
      assert.include(text, 'Une information sur la scolarité de votre enfant vous attend')
      for (const secret of ['Nina', 'Léa', '2de', 'absen', 'Anna'])
        assert.notInclude(`${subject} ${text}`, secret)
    }
    const lines = await DataAccess.query().where({ action: 'attendance.handle', isChange: true })
    assert.sameMembers(
      lines.map(({ targetId }) => targetId),
      [nina.id, lea.id]
    )
    const board = await dataOf(school.browser, 'GET', `/api/attendance/days/${absence.heldOn}`)
    for (const { handling } of board.absences) assert.isNotNull(handling.warnedAt)
  })

  test('wait for the next working morning, and check again before they leave', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { messages } = await useMail(cleanup)
    const { warn, preview, school, bruno, absence } = await openNotices(client)
    at('20:30')
    await renewSession(client, school.browser, school.person.id)
    const sentAt = await pick(preview(), (shown) => shown.sentAt)
    assert.equal(sentAt, '2026-10-06T07:00:00.000Z')
    assert.isNull(await warn())
    const jobs = await listNotices()
    for (const { startsAt } of jobs) assert.isAtLeast(startsAt, Date.parse(sentAt) - 60_000)
    await Guardianship.query().where('guardianId', bruno.id).update({ access: 'follow' })
    at('07:30', '2026-10-06')
    await renewSession(client, school.browser, school.person.id)
    assert.isEmpty(await runJobs())
    assert.deepEqual(
      messages.map(({ to }) => to[0]),
      ['anna@mail.example']
    )

    const alreadyWarned = await pick(preview(), (shown) => shown.alreadyWarned)
    assert.equal(alreadyWarned, 1)
    assert.isNull(await warn())
    await absence.merge({ voidedAt: absence.createdAt }).save()
    assert.isEmpty(await runJobs())
    assert.lengthOf(messages, 1)
  })

  test('wait again when they are late, and never leave twice', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { messages } = await useMail(cleanup)
    const { absence, preview, school } = await openNotices(client)
    const { recipients } = await preview()
    const body = {
      absences: [{ id: absence.id, version: absence.version }],
      recipients: recipients.map(({ id }: any) => id),
    }
    const send = () => codeOf(school.browser, 'POST', NOTICES, body)
    assert.sameMembers(await Promise.all([send(), send()]), [null, 'E_ABSENCE_CHANGED'])
    const planned = await listNotices()
    assert.lengthOf(planned, 2)
    at('21:00')
    const job = new SendFamilyNoticeJob()
    job.$hydrate(planned[0].payload, { jobId: 'late', name: 'late', attempt: 1 } as any)
    await job.execute()
    assert.isEmpty(messages)
    assert.lengthOf(await listNotices(), 3)
  })

  test('stay known when a roll call takes the absence back', async ({ client, assert }) => {
    const { warn, absence, teacher, maths, nina } = await openNotices(client)
    assert.isNull(await warn())
    const url = `/api/occurrences/${maths.id}/roll-call/pupils/${nina.id}`
    await dataOf(teacher, 'PUT', url, { ...sending([]), ...entry(nina.id, 'present', { seen: 1 }) })
    await absence.refresh()
    assert.isNotNull(absence.voidedAt)
  })

  test('are refused when something has changed since they were read', async ({
    client,
    assert,
  }) => {
    const { warn, absence, school, teacher, mother } = await openNotices(client)
    assert.equal(await warn([absence], school.browser, [randomUUID()]), 'E_RECIPIENTS_CHANGED')
    const body = { absences: [{ id: absence.id, version: 99 }], recipients: [randomUUID()] }
    assert.equal(await codeOf(school.browser, 'POST', NOTICES, body), 'E_ABSENCE_CHANGED')
    for (const browser of [teacher, mother])
      assert.equal(await warn([absence], browser), 'E_RIGHT_MISSING')
    assert.isEmpty(await listNotices())
  })

  test('show a family without anybody to warn, and work without a mail server', async ({
    client,
    assert,
  }) => {
    const { preview, warn, nina } = await openNotices(client)
    const { recipients } = await preview()
    assert.isTrue(recipients.every(({ isMailed }: any) => !isMailed))
    assert.isNull(await warn())
    assert.isEmpty(await listNotices())
    await Guardianship.query().where('pupilId', nina.id).update({ access: 'none' })
    const { withoutRecipient } = await preview()
    assert.deepEqual(
      withoutRecipient.map(({ id }: any) => id),
      [nina.id]
    )
  })
})

test.group('Family | absences to handle', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('list what the families have explained, whatever the day', async ({ client, assert }) => {
    const { say, mother, decide, reason, school, nina } = await openNotices(client)
    const read = () => dataOf(school.browser, 'GET', '/api/absences/to-handle')
    assert.isEmpty(await pick(read(), ({ absences }) => absences))
    assert.isNull(await say(mother))
    at('10:00', '2026-10-08')
    await renewSession(client, school.browser, school.person.id)
    const { absences } = await read()
    assert.equal(absences[0].pupil.id, nina.id)
    assert.equal(absences[0].handling.familyState, 'justified')
    assert.isNull(
      await decide({ familyState: 'justified', schoolState: 'accepted', reasonId: reason.id })
    )
    assert.isEmpty(await pick(read(), (shown) => shown.absences))
  })
})
