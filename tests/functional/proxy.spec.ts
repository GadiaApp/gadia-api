/**
 * The tests connect from the local machine, a trusted proxy by default. The
 * smoke test covers an unknown proxy.
 */
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import SecurityEvent from '#models/security_event'

test.group('Behind a proxy', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('counts the requests of each client apart', async ({ client }) => {
    const from = (ip: string) => client.get('/api').header('X-Forwarded-For', ip)

    for (let i = 0; i < 5; i++) {
      const response = await from('203.0.113.1')
      response.assertStatus(200)
    }
    const refused = await from('203.0.113.1')
    refused.assertStatus(429)
    const other = await from('203.0.113.2')
    other.assertStatus(200)
  })

  test('logs the address of the client, without its last part', async ({ client, assert }) => {
    const wrong = { login: 'nobody.here', password: 'wrong' }
    for (const address of ['198.51.100.7', '2001:db8:1234:5678::1']) {
      await client.post('/api/auth/login').header('X-Forwarded-For', address).json(wrong)
    }
    const rows = await SecurityEvent.query().orderBy('createdAt')
    assert.deepEqual(
      rows.map(({ address }) => address),
      ['198.51.100.0', '2001:db8:1234::']
    )
  })
})
