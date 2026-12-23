import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import AuditLog from '#models/audit_log'
import AuditService from '#services/audit_service'

test.group('AuditService', (group) => {
  group.each.setup(() => testUtils.db().withGlobalTransaction())

  test('keeps a sensitive entry readable, without its secrets', async ({ assert }) => {
    const { id } = await AuditService.record({
      action: 'test',
      sensitive: true,
      meta: { reason: 'visit', password: 'secret', ip: '203.0.113.77' },
    })

    const entry = await AuditLog.findOrFail(id)
    assert.isTrue(entry.sensitive)
    assert.equal(entry.meta.reason, 'visit')
    assert.notProperty(entry.meta, 'password')
    assert.notEqual(entry.meta.ip, '203.0.113.77')
  })
})
