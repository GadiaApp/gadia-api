import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import CalendarAddress from '#models/calendar_address'
import Guardianship from '#models/guardianship'
import SecurityEvent from '#models/security_event'
import { PASSWORD } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { goTo, publishDay } from '#tests/helpers/days'
import { addGuardian, signInStaff } from '#tests/helpers/family'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createProvider, openSpace } from '#tests/helpers/spaces'
import { signInAs } from '#tests/helpers/signed_in'

const PATH = '/api/account/calendars'

/**
 * Reads an address as a calendar does: without any cookie
 */
async function read(client: ApiClient, path: string) {
  const response = await new TestBrowser(client).send('GET', path)
  const text = response.status() === 200 ? response.text().replaceAll('\r\n ', '') : ''
  return { status: response.status(), text, headers: response.headers() }
}

const statusOf = (client: ApiClient, path: string) =>
  pick(read(client, path), ({ status }) => status)
const textOf = (client: ApiClient, path: string) => pick(read(client, path), ({ text }) => text)

const count = (text: string, part: string) => text.split(part).length - 1

async function open(browser: TestBrowser, kind: 'pupil' | 'teacher', personId: string) {
  const { path } = await dataOf(browser, 'POST', PATH, { kind, personId })
  return path as string
}

test.group('Calendar addresses', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('give a pupil their lessons, without signing in', async ({ client, assert }) => {
    const day = await publishDay(client)
    const browser = await signInAs(client, day.lea.id)
    const path = await open(browser, 'pupil', day.lea.id)
    const { status, text, headers } = await read(client, path)
    assert.equal(status, 200)
    assert.match(headers['content-type'], /^text\/calendar; charset=utf-8/i)
    assert.equal(headers['cache-control'], 'private, no-store')
    assert.include(text, 'SUMMARY:Mathématiques')
    assert.include(text, 'SUMMARY:Anglais')
    assert.notInclude(text, 'SUMMARY:EPS')
    assert.include(text, day.martin.lastName)
    assert.notInclude(text, `${day.lea.firstName} ${day.lea.lastName}`)
  })

  test('give a teacher their classes', async ({ client, assert }) => {
    const day = await publishDay(client)
    const browser = await signInAs(client, day.zoe.id)
    const { text } = await read(client, await open(browser, 'teacher', day.zoe.id))
    assert.include(text, 'SUMMARY:2de B\\, Anglais')
    assert.notInclude(text, 'Mathématiques')
  })

  test('are written nowhere, and are shown once', async ({ client, assert }) => {
    const day = await publishDay(client)
    const browser = await signInAs(client, day.lea.id)
    const path = await open(browser, 'pupil', day.lea.id)
    const token = path.split('/').at(-1)!.replace('.ics', '')
    const row = await CalendarAddress.firstOrFail()
    assert.notInclude(JSON.stringify(row.$attributes), token)
    const list = await dataOf(browser, 'GET', PATH)
    assert.lengthOf(list, 1)
    assert.containsSubset(list[0], { kind: 'pupil', personId: day.lea.id, lastReadAt: null })
    assert.notInclude(JSON.stringify(list), row.tokenHash)
    await read(client, path)
    const [used] = await dataOf(browser, 'GET', PATH)
    assert.isNotNull(used.lastReadAt)
  })

  test('stop when another one is asked for, or when removed', async ({ client, assert }) => {
    const day = await publishDay(client)
    const browser = await signInAs(client, day.lea.id)
    const first = await open(browser, 'pupil', day.lea.id)
    const second = await open(browser, 'pupil', day.lea.id)
    assert.equal(await statusOf(client, first), 404)
    assert.equal(await statusOf(client, second), 200)
    const [{ id }] = await dataOf(browser, 'GET', PATH)

    const other = await signInAs(client, day.zoe.id)
    assert.equal(await codeOf(other, 'DELETE', `${PATH}/${id}`), 'E_CALENDAR_NOT_FOUND')
    assert.equal(await statusOf(client, second), 200)
    assert.isNull(await codeOf(browser, 'DELETE', `${PATH}/${id}`))
    assert.equal(await statusOf(client, second), 404)
    const events = await SecurityEvent.query().where('personId', day.lea.id).orderBy('createdAt')
    const kinds = events.map(({ kind }) => kind).filter((kind) => kind.startsWith('calendar'))
    assert.deepEqual(kinds, ['calendar_opened', 'calendar_opened', 'calendar_removed'])
  })

  test('are refused for somebody else', async ({ client, assert }) => {
    const day = await publishDay(client)
    const pupil = await signInAs(client, day.lea.id)
    const { browser: school } = await signInStaff(client, 'management')
    const ask = (browser: TestBrowser, kind: string, personId: string) =>
      codeOf(browser, 'POST', PATH, { kind, personId })
    assert.equal(await ask(pupil, 'pupil', day.paul.id), 'E_CALENDAR_NOT_FOUND')
    assert.equal(await ask(pupil, 'teacher', day.zoe.id), 'E_CALENDAR_NOT_FOUND')
    assert.equal(await ask(school, 'pupil', day.lea.id), 'E_CALENDAR_NOT_FOUND')
    assert.isEmpty(await CalendarAddress.all())
  })

  test('follow the access of a guardian', async ({ client, assert }) => {
    const day = await publishDay(client)
    const marc = await createPerson('Marc', 'Martin')
    const link = await addGuardian(marc, day.lea)
    await addGuardian(marc, day.paul)
    const browser = await signInAs(client, marc.id)
    const lea = await open(browser, 'pupil', day.lea.id)
    const paul = await open(browser, 'pupil', day.paul.id)
    assert.include(await textOf(client, paul), 'SUMMARY:EPS')
    assert.equal(await statusOf(client, lea), 200)
    await Guardianship.query().where('id', link.id).update({ access: 'none' })
    assert.equal(await statusOf(client, lea), 404)
    assert.equal(await statusOf(client, paul), 200)
    await Account.query().where('personId', marc.id).update({ status: 'disabled' })
    assert.equal(await statusOf(client, paul), 404)
  })

  test('stop once nobody can come into the space', async ({ client, assert }) => {
    const day = await publishDay(client)
    const browser = await signInAs(client, day.lea.id)
    const path = await open(browser, 'pupil', day.lea.id)
    const { id } = await createProvider()
    await openSpace('pupil', false, [id])
    assert.equal(await statusOf(client, path), 200)
    await openSpace('pupil', false)
    assert.equal(await statusOf(client, path), 404)
  })

  test('stop when the account closes its devices or changes its password', async ({
    client,
    assert,
  }) => {
    const day = await publishDay(client)
    const browser = await signInAs(client, day.lea.id)
    const other = await signInAs(client, day.zoe.id)
    const kept = await open(other, 'teacher', day.zoe.id)
    const first = await open(browser, 'pupil', day.lea.id)
    assert.isNull(await codeOf(browser, 'DELETE', '/api/account/sessions'))
    assert.equal(await statusOf(client, first), 404)

    const second = await open(browser, 'pupil', day.lea.id)
    const passwords = { currentPassword: PASSWORD, newPassword: 'une autre phrase assez longue' }
    assert.isNull(await codeOf(browser, 'POST', '/api/account/password', passwords))
    assert.equal(await statusOf(client, second), 404)
    assert.equal(await statusOf(client, kept), 200)
  })

  test('tell a family about a change the next morning', async ({ client, assert }) => {
    const day = await publishDay(client)
    const lesson = await day.lessonOf(day.courses.maths.id)
    goTo('2026-10-02T20:30:00Z')
    const { browser: staff } = await signInStaff(client, 'school_life')
    const path = await open(await signInAs(client, day.lea.id), 'pupil', day.lea.id)
    assert.isNull(await day.act('PUT', lesson, 'cancellation', {}, staff))
    const evening = await read(client, path)
    assert.notInclude(evening.text, 'Annulé')
    goTo('2026-10-05T07:01:00Z')
    const morning = await read(client, path)
    assert.equal(count(morning.text, 'SUMMARY:Annulé : Mathématiques'), 1)
    const onMonday = 'DTSTART:20261005T'
    assert.equal(count(morning.text, onMonday), count(evening.text, onMonday))
  })

  test('never tell why a teacher is away', async ({ client, assert }) => {
    const day = await publishDay(client)
    await day.declare(day.zoe.id, { reason: 'Rendez-vous secret' })
    const path = await open(await signInAs(client, day.zoe.id), 'teacher', day.zoe.id)
    assert.notInclude(await textOf(client, path), 'secret')
  })

  test('answer the same thing to every wrong address', async ({ client, assert }) => {
    for (const token of ['x', 'a'.repeat(43), `${'a'.repeat(43)}.ics`, '%00', 'a'.repeat(5000)]) {
      const response = await new TestBrowser(client).send('GET', `/api/calendars/${token}`)
      assert.equal(response.status(), 404)
      assert.equal(response.body().error.code, 'E_CALENDAR_NOT_FOUND')
    }
  })

  test('keep their own limit when the network has used its own', async ({ client, assert }) => {
    const day = await publishDay(client)
    const path = await open(await signInAs(client, day.lea.id), 'pupil', day.lea.id)
    const network = new TestBrowser(client, '198.51.100.7')
    const statuses: number[] = []
    for (let i = 0; i < 8; i++) {
      const response = await network.send('GET', '/api/calendars/unknown')
      statuses.push(response.status())
    }
    assert.include(statuses, 429)
    const known = await network.send('GET', path)
    assert.equal(known.status(), 200)
  })
})
