import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import { Schedule } from '@adonisjs/queue'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import drive from '@adonisjs/drive/services/main'
import DataAccess from '#models/data_access'
import SecurityEvent from '#models/security_event'
import StoredFile from '#models/stored_file'
import FileService from '#services/file_service'
import LogPurgeService from '#services/log_purge_service'
import SchemaService from '#services/schema_service'
import { registerSchedules } from '#start/scheduler'
import { startSilentServer } from '#tests/helpers/silent_server'
import { startWorker, waitFor } from '#tests/helpers/worker'

/**
 * Writes a line in each log
 */
async function createLines(daysAgo: number) {
  const createdAt = DateTime.now().minus({ days: daysAgo })
  const userAgent = `${daysAgo} days ago`
  await SecurityEvent.create({ kind: 'signed_in', userAgent, createdAt })
  const access = { personId: randomUUID(), action: 'pupil.identity' as const, isRefused: false }
  await DataAccess.create({ ...access, createdAt })
}

async function listAges() {
  const events = await SecurityEvent.query().orderBy('createdAt')
  const accesses = await DataAccess.all()
  const ages = events.map(({ userAgent }) => userAgent)
  return accesses.length === events.length ? ages : [...ages, 'the other log differs']
}

test.group('Log purge', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('removes the lines older than {days} days')
    .with([{ days: 183 }, { days: 365 }, { days: 366 }])
    .run(async ({ assert }, { days }) => {
      await createLines(days + 1)
      await createLines(days - 1)
      const one = { securityEvents: 1, dataAccesses: 1 }
      assert.deepEqual(await new LogPurgeService().run(undefined, days), one)
      assert.deepEqual(await listAges(), [`${days - 1} days ago`])
    })

  test('keeps the lines for a year by default', async ({ assert }) => {
    await createLines(366)
    await createLines(364)
    await new LogPurgeService().run()
    assert.deepEqual(await listAges(), ['364 days ago'])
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
        { id: 'purge-logs', cronExpression: '30 3 * * *' },
        { id: 'purge-deleted-files', cronExpression: '45 3 * * *' },
        { id: 'purge-sign-in-data', cronExpression: '0 4 * * *' },
        { id: 'purge-imports', cronExpression: '15 4 * * *' },
        { id: 'purge-calculations', cronExpression: '25 4 * * *' },
        { id: 'purge-attendance', cronExpression: '35 4 * * *' },
        { id: 'read-timetables', cronExpression: '50 4 * * *' },
        { id: 'purge-displays', cronExpression: '20 4 * * *' },
        { id: 'purge-records', cronExpression: '40 4 * * *' },
        { id: 'warn-of-records', cronExpression: '*/10 * * * *' },
      ]
    )
  })

  test('runs the scheduled purge', async ({ assert, cleanup }) => {
    await createLines(400)
    await createLines(1)
    const worker = startWorker(cleanup, 'worker')
    await waitFor(async () => (await Schedule.find('purge-logs')) !== null)

    const schedule = await Schedule.find('purge-logs')
    await schedule!.trigger()
    await waitFor(async () => {
      const ages = await listAges()
      return ages.length === 1
    })

    assert.deepEqual(await listAges(), ['1 days ago'])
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
