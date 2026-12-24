import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { TestBrowser } from '#tests/helpers/browser'
import { PASSWORD, createActive } from '#tests/helpers/accounts'

async function signIn(client: ApiClient, login = 'paul.martin') {
  const browser = new TestBrowser(client)
  await browser.send('POST', '/api/auth/login', { login, password: PASSWORD })
  return browser
}

async function listSessions(browser: TestBrowser) {
  const response = await browser.send('GET', '/api/account/sessions')
  response.assertStatus(200)
  return response.body().data as { id: string; isCurrent: boolean }[]
}

test.group('My account', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('requires a session on {method} {url}')
    .with([
      { method: 'GET', url: '/api/auth/session' },
      { method: 'POST', url: '/api/account/password' },
      { method: 'GET', url: '/api/account/sessions' },
      { method: 'DELETE', url: '/api/account/sessions' },
      { method: 'DELETE', url: `/api/account/sessions/${randomUUID()}` },
    ] as const)
    .run(async ({ client, assert }, { method, url }) => {
      const response = await new TestBrowser(client).send(method, url)
      response.assertStatus(401)
      assert.equal(response.body().error.code, 'E_SIGNED_OUT')
    })

  test('lists the devices, without any secret', async ({ client, assert }) => {
    await createActive('Paul')
    await createActive('Anne')
    await signIn(client, 'anne.martin')
    await signIn(client)
    const browser = await signIn(client)
    const sessions = await listSessions(browser)
    assert.lengthOf(sessions, 2)
    assert.lengthOf(
      sessions.filter(({ isCurrent }) => isCurrent),
      1
    )
    assert.sameMembers(Object.keys(sessions[0]), [
      'id',
      'userAgent',
      'isShared',
      'createdAt',
      'lastSeenAt',
      'isCurrent',
    ])
  })

  test('closes one device, even written in capitals', async ({ client, assert }) => {
    await createActive()
    const other = await signIn(client)
    const browser = await signIn(client)
    const sessions = await listSessions(browser)
    const { id } = sessions.find(({ isCurrent }) => !isCurrent)!
    const closed = await browser.send('DELETE', `/api/account/sessions/${id.toUpperCase()}`)
    closed.assertStatus(200)
    const response = await other.send('GET', '/api/auth/session')
    response.assertStatus(401)
    assert.lengthOf(await listSessions(browser), 1)
  })

  test('closes the others', async ({ client, assert }) => {
    await createActive()
    await signIn(client)
    await signIn(client)
    const browser = await signIn(client)
    await browser.send('DELETE', '/api/account/sessions')
    const sessions = await listSessions(browser)
    assert.deepEqual(
      sessions.map(({ isCurrent }) => isCurrent),
      [true]
    )
  })

  test('does not find the device of someone else', async ({ client, assert }) => {
    await createActive('Paul')
    await createActive('Anne')
    const anne = await signIn(client, 'anne.martin')
    const [{ id }] = await listSessions(anne)
    const paul = await signIn(client)
    for (const wrong of [id, randomUUID()]) {
      const response = await paul.send('DELETE', `/api/account/sessions/${wrong}`)
      response.assertStatus(404)
    }
    assert.lengthOf(await listSessions(anne), 1)
  })
})
