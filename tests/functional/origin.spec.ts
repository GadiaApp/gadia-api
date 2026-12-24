import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Session from '#models/session'
import env from '#start/env'
import { TestBrowser } from '#tests/helpers/browser'
import { PASSWORD, createActive } from '#tests/helpers/accounts'

const LOGIN = { login: 'paul.martin', password: PASSWORD }
const OWN = new URL(env.get('APP_URL')).origin

test.group('Origin', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('refuses a change sent from {$self}')
    .with([
      'https://example.com',
      'null',
      OWN.replace('://', '://other.'),
      `${OWN}0`,
      OWN.replace('http:', 'https:'),
    ])
    .run(async ({ client, assert }, origin) => {
      await createActive()
      const browser = new TestBrowser(client)
      await browser.send('POST', '/api/auth/login', LOGIN, { Origin: OWN })
      assert.lengthOf(await Session.all(), 1)
      for (const [method, url] of [
        ['POST', '/api/auth/login'],
        ['POST', '/api/auth/logout'],
        ['DELETE', '/api/account/sessions'],
      ] as const) {
        const response = await browser.send(method, url, LOGIN, { Origin: origin })
        response.assertStatus(403)
        assert.equal(response.body().error.code, 'E_WRONG_ORIGIN')
      }
      assert.lengthOf(await Session.all(), 1)
    })

  test('gives no right to another site', async ({ client, assert }) => {
    const browser = new TestBrowser(client)
    const response = await browser.send('GET', '/api', undefined, { Origin: 'https://example.com' })
    response.assertStatus(200)
    assert.isUndefined(response.header('access-control-allow-origin'))
  })
})
