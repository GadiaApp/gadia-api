import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import router from '@adonisjs/core/services/router'
import testUtils from '@adonisjs/core/services/test_utils'
import env from '#start/env'
import type { SecurityEventKind } from '#contracts/logs'
import DataAccess from '#models/data_access'
import SecurityEvent from '#models/security_event'
import { PASSWORD } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

async function setup(client: ApiClient) {
  const school = await createFamilies()
  return {
    ...school,
    admin: await signInStaff(client, 'admin'),
    manager: await signInStaff(client, 'management'),
  }
}

async function read(browser: TestBrowser, url: string) {
  const response = await browser.send('GET', url)
  return response.body().data
}

const addEvents = (count: number, createdAt: DateTime, kind: SecurityEventKind = 'signed_out') =>
  SecurityEvent.createMany(Array.from({ length: count }, () => ({ kind, createdAt })))

test.group('Logs | routes', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('can only be read', async ({ assert }) => {
    const routes = Object.values(router.toJSON())
      .flat()
      .filter(({ pattern }) => pattern.startsWith('/api/logs'))
    assert.lengthOf(routes, 2)
    for (const { methods } of routes) assert.sameMembers(methods, ['GET', 'HEAD'])
  })

  test('are closed to the others', async ({ client, assert }) => {
    const { martin, lea, classB } = await setup(client)
    const cpe = await signInStaff(client, 'school_life', [classB.levelId!])
    const browsers = [await signInAs(client, martin.id), await signInAs(client, lea.id)]
    for (const browser of [...browsers, cpe.browser]) {
      for (const log of ['security', 'accesses']) {
        const response = await browser.send('GET', `/api/logs/${log}`)
        assert.equal(response.status(), 403)
      }
    }
  })

  test('name the people, and leave a line', async ({ client, assert }) => {
    const { admin, manager, lea, classB } = await setup(client)
    await manager.browser.send('GET', `/api/pupils/${lea.id}`)
    await manager.browser.send('GET', `/api/groups/${classB.id}/pupils`)
    const gone = randomUUID()
    await DataAccess.create({
      personId: gone,
      action: 'log.read',
      isRefused: true,
      isChange: false,
    })
    const { accesses } = await read(admin.browser, '/api/logs/accesses')
    const summary = accesses.map(({ person, action, targetPerson, targetGroup }: any) => [
      person.lastName ?? person.id,
      action,
      targetPerson?.firstName ?? targetGroup,
    ])
    assert.includeDeepMembers(summary, [
      ['management', 'pupil.identity', 'Léa'],
      ['management', 'pupil.identity', '2de B'],
      [gone, 'log.read', null],
    ])

    const again = await read(manager.browser, '/api/logs/accesses?action=log.read')
    assert.equal(again.accesses[0].person.id, admin.person.id)
    assert.equal(again.accesses[0].targetKind, 'log')
  })

  test('are filtered by person, kind and day', async ({ client, assert }) => {
    const { admin, manager, lea } = await setup(client)
    await manager.browser.send('POST', '/api/accounts/codes', { personIds: [lea.id] })
    const kinds = async (query: string) => {
      const { events } = await read(admin.browser, `/api/logs/security?${query}`)
      return events.map(({ kind }: { kind: string }) => kind)
    }
    assert.deepEqual(await kinds(`personId=${lea.id}`), ['code_issued'])
    assert.sameMembers(await kinds(`personId=${manager.person.id}`), ['code_issued', 'signed_in'])
    assert.deepEqual(await kinds('kind=code_issued'), ['code_issued'])

    const zone = env.get('TZ')
    await SecurityEvent.query().delete()
    await addEvents(1, DateTime.fromISO('2026-09-10T00:00:00', { zone }))
    await addEvents(1, DateTime.fromISO('2026-09-10T23:59:59', { zone }))
    await addEvents(1, DateTime.fromISO('2026-09-11T00:00:00', { zone }), 'activated')
    assert.lengthOf(await kinds('from=2026-09-10&until=2026-09-10'), 2)
    assert.deepEqual(await kinds('from=2026-09-11'), ['activated'])
    assert.lengthOf(await kinds('until=2026-09-09'), 0)

    const byPupil = await read(manager.browser, `/api/logs/accesses?personId=${lea.id}`)
    assert.isNotEmpty(byPupil.accesses)
  })

  test('are read page after page, without a hole', async ({ client, assert }) => {
    const { admin } = await setup(client)
    await SecurityEvent.query().delete()
    const same = DateTime.now().minus({ days: 1 })
    await addEvents(120, same)
    const seen: string[] = []
    const sizes: number[] = []
    let next: string | null = null
    do {
      const query: string = next ? `?before=${next}` : ''
      const page: any = await read(admin.browser, `/api/logs/security${query}`)
      seen.push(...page.events.map(({ id }: { id: string }) => id))
      sizes.push(page.events.length)
      next = page.next
      await addEvents(3, DateTime.now())
    } while (next && sizes.length < 5)
    assert.deepEqual(sizes, [50, 50, 20])
    assert.equal(new Set(seen).size, 120)
  })
})

test.group('Logs | own events', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('show only mine, without who else acted', async ({ client, assert }) => {
    const { manager, lea, paul } = await setup(client)
    await signInAs(client, paul.id)
    const browser = await signInAs(client, lea.id)
    await manager.browser.send('POST', '/api/accounts/codes', { personIds: [lea.id] })
    await manager.browser.send('PATCH', `/api/people/${lea.id}`, { isContactConfidential: true })
    const wrong = { login: 'lea.martin', password: `${PASSWORD}!` }
    await new TestBrowser(client).send('POST', '/api/auth/login', wrong)

    const response = await browser.send('GET', '/api/account/events')
    const { events } = response.body().data
    assert.sameDeepMembers(
      events.map(({ kind, isByOther, address }: any) => ({
        kind,
        isByOther,
        hasAddress: address !== null,
      })),
      [
        { kind: 'signed_in', isByOther: false, hasAddress: true },
        { kind: 'code_issued', isByOther: true, hasAddress: false },
        { kind: 'sign_in_failed', isByOther: false, hasAddress: true },
      ]
    )
    assert.notInclude(response.text(), manager.person.id)
  })
})
