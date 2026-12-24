import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import { Schedule } from '@adonisjs/queue'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import drive from '@adonisjs/drive/services/main'
import AuditLog from '#models/audit_log'
import StoredFile from '#models/stored_file'
import AuditPurgeService from '#services/audit_purge_service'
import FileService from '#services/file_service'
import SchemaService from '#services/schema_service'
import { registerSchedules } from '#start/scheduler'
import { startSilentServer } from '#tests/helpers/silent_server'
import { startWorker, waitFor } from '#tests/helpers/worker'

function createLog(daysAgo: number) {
  return AuditLog.create({
    action: `${daysAgo} days ago`,
    createdAt: DateTime.now().minus({ days: daysAgo }),
  })
}

async function listActions() {
  const logs = await AuditLog.all()
  return logs.map(({ action }) => action)
}

test.group('Audit purge', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('removes logs older than the retention period', async ({ assert }) => {
    await createLog(181)
    await createLog(179)

    assert.equal(await new AuditPurgeService().run(), 1)
    assert.deepEqual(await listActions(), ['179 days ago'])
    assert.equal(await new AuditPurgeService().run(), 0)
  })
})

test.group('Worker', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('registers each schedule once', async ({ assert }) => {
    await registerSchedules()
    await registerSchedules()

    const schedules = await Schedule.list()
    assert.sameDeepMembers(
      schedules.map(({ id, cronExpression }) => ({ id, cronExpression })),
      [
        { id: 'purge-audit-logs', cronExpression: '30 3 * * *' },
        { id: 'purge-deleted-files', cronExpression: '45 3 * * *' },
        { id: 'purge-sign-in-data', cronExpression: '0 4 * * *' },
      ]
    )
  })

  test('runs the scheduled purge', async ({ assert, cleanup }) => {
    await createLog(181)
    await createLog(1)
    const worker = startWorker(cleanup, 'worker')
    await waitFor(async () => (await Schedule.find('purge-audit-logs')) !== null)

    const schedule = await Schedule.find('purge-audit-logs')
    await schedule!.trigger()
    await waitFor(async () => (await AuditLog.findBy('action', '181 days ago')) === null)

    assert.deepEqual(await listActions(), ['1 days ago'])
    assert.equal(await worker.stop(), 0)
  }).timeout(20_000)

  test('runs the scheduled purge of files', async ({ assert, cleanup }) => {
    const service = new FileService()
    const file = await service.store(new Uint8Array([1]), { name: 'a', contentType: 'text/plain' })
    await file.merge({ deletedAt: DateTime.now().minus({ days: 8 }) }).save()

    startWorker(cleanup, 'worker')
    await waitFor(async () => (await Schedule.find('purge-deleted-files')) !== null)
    const schedule = await Schedule.find('purge-deleted-files')
    await schedule!.trigger()

    await waitFor(async () => (await StoredFile.find(file.id)) === null)
    assert.isFalse(await drive.use().exists(file.key))
  }).timeout(20_000)

  test('gives up on a database that never answers', async ({ assert, cleanup }) => {
    const silent = await startSilentServer()
    db.manager.add('silent', {
      client: 'pg',
      connection: { host: '127.0.0.1', port: silent.port, user: 'gadia', database: 'gadia' },
    })
    cleanup(async () => {
      silent.stop()
      await db.manager.close('silent', true)
    })

    const service = new SchemaService()
    service.connectionName = 'silent'
    await assert.rejects(() => service.assertCurrent(500), /database/i)
  })
})
