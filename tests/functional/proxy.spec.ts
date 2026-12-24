/**
 * The tests connect from the local machine, a trusted proxy by default. The
 * smoke test covers an unknown proxy.
 */
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import AuditLog from '#models/audit_log'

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

  test('audits the address of the client, without its last part', async ({ client, assert }) => {
    await client.get('/api').header('X-Forwarded-For', '198.51.100.7')
    await client.get('/api').header('X-Forwarded-For', '2001:db8:1234:5678::1')
    const rows = await AuditLog.query().orderBy('id')
    assert.deepEqual(
      rows.map(({ meta }) => (meta as { ip: string }).ip),
      ['198.51.100.0', '2001:db8:1234::']
    )
  })
})
