import { createHash } from 'node:crypto'
import type { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import drive from '@adonisjs/drive/services/main'
import env from '#start/env'
import { s3Options } from '#config/drive'
import StoredFile from '#models/stored_file'
import FileService from '#services/file_service'

const service = new FileService()
const CONTENT = new TextEncoder().encode('Bulletin fictif')
const INFO = { name: '../bulletin é.pdf', contentType: 'application/pdf' }

async function listKeys() {
  const { objects } = await drive.use().listAll('', { recursive: true })
  return [...objects].flatMap((object) => ('key' in object ? [object.key] : []))
}

async function removedFile(daysAgo: number) {
  const file = await service.store(CONTENT, INFO)
  return file.merge({ deletedAt: DateTime.now().minus({ days: daysAgo }) }).save()
}

async function readAll(stream: Readable) {
  return new Uint8Array(await buffer(stream))
}

/**
 * This suite runs on the disk set by STORAGE_DISK. The CI runs it twice.
 */
test.group(`File service | ${env.get('STORAGE_DISK')}`, (group) => {
  group.setup(async () => {
    if (env.get('STORAGE_DISK') !== 's3') return
    if (!env.get('S3_BUCKET')!.endsWith('-test')) {
      throw new Error('These tests empty the bucket: its name must end with "-test"')
    }
    const client = new S3Client(s3Options())
    try {
      await client.send(new CreateBucketCommand({ Bucket: env.get('S3_BUCKET') }))
    } catch (error) {
      if (!(error as Error).name.startsWith('BucketAlready')) throw error
    }
  })
  group.each.setup(() => testUtils.db().truncate())
  group.each.setup(() => drive.use().deleteAll())

  test('stores content and describes it', async ({ assert }) => {
    const file = await service.store(CONTENT, INFO)

    assert.equal(file.name, INFO.name)
    assert.equal(file.size, CONTENT.length)
    assert.equal(file.sha256, createHash('sha256').update(CONTENT).digest('hex'))
    assert.deepEqual(await readAll(await service.read(file.id)), CONTENT)
  })

  test('never uses the original name as a path', async ({ assert }) => {
    const file = await service.store(CONTENT, INFO)
    assert.deepEqual(await listKeys(), [`files/${file.id.slice(0, 2)}/${file.id}`])
  })

  test('hides a removed file but keeps its content', async ({ assert }) => {
    const file = await service.store(CONTENT, INFO)
    await service.remove(file.id)

    await assert.rejects(() => service.read(file.id), /not found/i)
    assert.isTrue(await drive.use().exists(file.key))
  })

  test('answers "not found" for an unknown or malformed id', async ({ assert }) => {
    await assert.rejects(() => service.read('9b2f7f0e-0000-4000-8000-000000000000'), /not found/i)
    await assert.rejects(() => service.read("1' or 1=1"), /not found/i)
  })

  test('follows the transaction of the caller', async ({ assert }) => {
    const file = await service.store(CONTENT, INFO)
    const trx = await db.transaction()
    await service.remove(file.id, trx)
    await trx.rollback()

    assert.deepEqual(await readAll(await service.read(file.id)), CONTENT)
  })

  test('leaves no content behind when the database refuses the file', async ({ assert }) => {
    const trx = await db.transaction()
    await trx.rollback()

    await assert.rejects(() => service.store(CONTENT, INFO, trx))
    assert.lengthOf(await listKeys(), 0)
    assert.lengthOf(await StoredFile.all(), 0)
  })

  test('leaves no content behind when the caller rolls back', async ({ assert }) => {
    const trx = await db.transaction()
    await service.store(CONTENT, INFO, trx)
    await trx.rollback()

    assert.lengthOf(await listKeys(), 0)
  })

  test('leaves no partial content behind when writing fails', async ({ assert, cleanup }) => {
    const disk = drive.use()
    const put = disk.put
    disk.put = async (key) => {
      await put.call(disk, key, 'half')
      throw new Error('No space left')
    }
    cleanup(() => {
      disk.put = put
    })

    await assert.rejects(() => service.store(CONTENT, INFO), 'No space left')
    if (env.get('STORAGE_DISK') === 'local') {
      await assert.rejects(() => service.check(), 'No space left')
    }
    assert.lengthOf(await listKeys(), 0)
  })

  test('purges the other files when one cannot be erased', async ({ assert, cleanup }) => {
    const stuck = await removedFile(9)
    const healthy = await removedFile(8)
    const disk = drive.use()
    const remove = disk.delete
    disk.delete = async (key) => {
      if (key === stuck.key) throw new Error('Permission denied')
      return remove.call(disk, key)
    }
    cleanup(() => {
      disk.delete = remove
    })

    await assert.rejects(() => service.purgeDeleted(), /1 of 2/)
    assert.isNotNull(await StoredFile.find(stuck.id))
    assert.isNull(await StoredFile.find(healthy.id))
  })

  test('purges removed files after seven days', async ({ assert }) => {
    const active = await service.store(CONTENT, INFO)
    const [old, recent] = [await removedFile(8), await removedFile(6)]

    assert.equal(await service.purgeDeleted(), 1)
    assert.sameMembers(await listKeys(), [active.key, recent.key])
    assert.isNull(await StoredFile.find(old.id))
    assert.equal(await service.purgeDeleted(), 0)
  })

  test('finishes a purge interrupted after the content was erased', async ({ assert }) => {
    const file = await removedFile(8)
    await drive.use().delete(file.key)

    assert.equal(await service.purgeDeleted(), 1)
    assert.isNull(await StoredFile.find(file.id))
  })

  test('checks that the disk is usable', async ({ assert }) => {
    await service.check()
    assert.lengthOf(await listKeys(), 0)
  })
})
