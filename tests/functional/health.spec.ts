import { setTimeout as delay } from 'node:timers/promises'
import { chmod, mkdir } from 'node:fs/promises'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import app from '@adonisjs/core/services/app'
import env from '#start/env'
import AuditLog from '#models/audit_log'
import SchemaService from '#services/schema_service'
import { startSilentServer } from '#tests/helpers/silent_server'

const LIVE = '/api/health/live'
const READY = '/api/health/ready'

/**
 * Makes the health check use a server that refuses, or never answers
 */
function useDatabaseAt(port: number) {
  const name = `unreachable_${port}`
  db.manager.add(name, {
    client: 'pg',
    connection: { host: '127.0.0.1', port, user: 'gadia', database: 'gadia' },
  })
  const service = new SchemaService()
  service.connectionName = name
  app.container.swap(SchemaService, () => service)

  return async () => {
    app.container.restore(SchemaService)
    await db.manager.close(name, true)
  }
}

test.group('Health', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('is live and ready when everything works', async ({ client }) => {
    const live = await client.get(LIVE)
    live.assertStatus(200)

    const ready = await client.get(READY)
    ready.assertStatus(200)
    ready.assertBodyContains({
      success: true,
      data: { database: 'ok', schema: 'current', storage: 'ok' },
    })
  })

  test('is not ready when the database is newer than the code', async ({ client, cleanup }) => {
    const name = 'database/migrations/9999_from_the_future'
    await db.table('adonis_schema').insert({ name, batch: 99 })
    cleanup(async () => {
      await db.from('adonis_schema').where({ name }).delete()
    })

    const ready = await client.get(READY)
    ready.assertStatus(503)
    ready.assertBodyContains({ success: false, data: { database: 'ok', schema: 'ahead' } })
  })

  test('is not ready when a migration is missing', async ({ client, cleanup }) => {
    const row = await db.from('adonis_schema').orderBy('id', 'desc').firstOrFail()
    await db.from('adonis_schema').where('id', row.id).delete()
    cleanup(async () => {
      await db.table('adonis_schema').insert(row)
    })

    const ready = await client.get(READY)
    ready.assertStatus(503)
    ready.assertBodyContains({ data: { database: 'ok', schema: 'behind' } })
  })

  test('stays live without a database and hides the cause', async ({ client, assert, cleanup }) => {
    cleanup(useDatabaseAt(1))

    const ready = await client.get(READY)
    ready.assertStatus(503)
    ready.assertBodyContains({
      success: false,
      data: { database: 'unavailable', schema: 'unknown' },
    })
    assert.notInclude(ready.text(), 'ECONNREFUSED')

    const live = await client.get(LIVE)
    live.assertStatus(200)
  })

  test('is not ready when files cannot be written', async ({ client, assert, cleanup }) => {
    const folder = app.makePath(env.get('STORAGE_PATH')!)
    await mkdir(folder, { recursive: true })
    await chmod(folder, 0o555)
    cleanup(() => chmod(folder, 0o755))

    const ready = await client.get(READY)
    ready.assertStatus(503)
    ready.assertBodyContains({ success: false, data: { database: 'ok', storage: 'unavailable' } })
    assert.notInclude(ready.text(), 'EACCES')
  }).skip(env.get('STORAGE_DISK') !== 'local', 'Local disk only')

  test('gives up quickly when the database never answers', async ({ client, assert, cleanup }) => {
    const silent = await startSilentServer()
    const restore = useDatabaseAt(silent.port)
    cleanup(async () => {
      silent.stop()
      await restore()
    })

    const start = Date.now()
    const ready = await client.get(READY)
    ready.assertStatus(503)
    assert.isBelow(Date.now() - start, 3000)
  })

  test('runs a single check for simultaneous probes', async ({ client, assert, cleanup }) => {
    let checks = 0
    class CountingService extends SchemaService {
      async status() {
        checks++
        await delay(100)
        return super.status()
      }
    }
    app.container.swap(SchemaService, () => new CountingService())
    cleanup(() => app.container.restore(SchemaService))

    const responses = await Promise.all([1, 2, 3, 4].map(() => client.get(READY)))
    for (const response of responses) response.assertStatus(200)
    assert.equal(checks, 1)

    await client.get(READY)
    assert.equal(checks, 2)
  })

  test('treats a trailing slash as the same probe', async ({ client, assert }) => {
    const statuses: number[] = []
    for (let i = 0; i < 10; i++) {
      const live = await client.get(`${LIVE}/`)
      statuses.push(live.status())
    }

    assert.deepEqual([...new Set(statuses)], [200])
    assert.lengthOf(await AuditLog.all(), 0)
  })

  test('is neither limited nor audited', async ({ client, assert }) => {
    const statuses: number[] = []
    for (let i = 0; i < 10; i++) {
      const live = await client.get(LIVE)
      const ready = await client.get(READY)
      statuses.push(live.status(), ready.status())
    }

    assert.deepEqual([...new Set(statuses)], [200])
    assert.lengthOf(await AuditLog.all(), 0)
  })
})
