import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import { DateTime } from 'luxon'
import drive from '@adonisjs/drive/services/main'
import logger from '@adonisjs/core/services/logger'
import { errors } from '@adonisjs/lucid'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import env from '#start/env'
import StoredFile from '#models/stored_file'

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i

/**
 * Must stay longer than the time between two backups
 */
const KEEP_DELETED_DAYS = 7

export default class FileService {
  /**
   * Writes the content first: a description never points to missing content
   */
  async store(
    content: Uint8Array,
    info: { name: string; contentType: string },
    trx?: TransactionClientContract,
    deletedAt: DateTime | null = null
  ): Promise<StoredFile> {
    const file = new StoredFile().fill({
      ...{ id: randomUUID(), deletedAt },
      name: info.name,
      contentType: info.contentType,
      size: content.length,
      sha256: createHash('sha256').update(content).digest('hex'),
    })
    if (trx) {
      file.useTransaction(trx)
      trx.after('rollback', () => this.discard(file))
    }

    try {
      await drive.use().put(file.key, content, { contentType: file.contentType })
      return await file.save()
    } catch (error) {
      await this.discard(file)
      throw error
    }
  }

  /**
   * Same as "store" for a large file that is on the disk of the server: it is never whole in memory.
   */
  async storeFrom(
    path: string,
    info: { name: string; contentType: string },
    trx: TransactionClientContract
  ): Promise<StoredFile> {
    const hash = createHash('sha256')
    await pipeline(createReadStream(path), hash)
    const { size } = await stat(path)
    const file = new StoredFile().fill({
      ...{ id: randomUUID(), ...info, size },
      sha256: hash.digest('hex'),
    })
    file.useTransaction(trx)
    trx.after('rollback', () => this.discard(file))
    try {
      await drive.use().copyFromFs(path, file.key, { contentType: file.contentType })
      return await file.save()
    } catch (error) {
      await this.discard(file)
      throw error
    }
  }

  /**
   * Same as "store" before anything uses the file: unless "keep" follows, it is erased like the
   * removed ones. A slow disk then holds no other change back.
   */
  async prepare(content: Uint8Array, info: { name: string; contentType: string }) {
    return this.store(content, info, undefined, DateTime.now())
  }

  async keep(id: string, trx: TransactionClientContract): Promise<void> {
    await StoredFile.query({ client: trx }).where({ id }).update({ deletedAt: null })
  }

  async read(id: string): Promise<Readable> {
    if (!UUID.test(id)) throw new errors.E_ROW_NOT_FOUND()

    const file = await StoredFile.query().where({ id }).whereNull('deleted_at').firstOrFail()
    return drive.use().getStream(file.key)
  }

  /**
   * Hides the file. Its content stays for a while, so that a backup of the
   * database never points to content that is already gone.
   */
  async remove(id: string, trx?: TransactionClientContract): Promise<void> {
    if (!UUID.test(id)) throw new errors.E_ROW_NOT_FOUND()

    await StoredFile.query({ client: trx })
      .where({ id })
      .whereNull('deleted_at')
      .update({ deletedAt: DateTime.now().toJSDate() })
  }

  /**
   * Erases the files removed long enough ago, and returns how many. Each
   * content goes before its description: after an interruption, the next run
   * finds the file again and finishes the work.
   */
  async purgeDeleted(now = DateTime.now()): Promise<number> {
    const limit = now.minus({ days: KEEP_DELETED_DAYS }).toJSDate()
    const files = await StoredFile.query().where('deleted_at', '<', limit)

    let failures = 0
    for (const file of files) {
      try {
        await drive.use().delete(file.key)
        await file.delete()
      } catch (error) {
        failures++
        logger.error({ err: error, fileId: file.id }, 'Deleted file could not be erased')
      }
    }
    if (failures > 0) throw new Error(`${failures} of ${files.length} files could not be erased`)
    return files.length
  }

  /**
   * Throws when files cannot be used. The local check really writes, which
   * also detects a full disk.
   */
  async check(): Promise<void> {
    const disk = drive.use()
    if (env.get('STORAGE_DISK') === 's3') {
      await disk.listAll('files/')
      return
    }
    const key = `.health-${randomUUID()}`
    try {
      await disk.put(key, 'ok')
    } finally {
      await disk.delete(key)
    }
  }

  private async discard(file: StoredFile) {
    try {
      await drive.use().delete(file.key)
    } catch (error) {
      logger.error({ err: error, fileId: file.id }, 'Unused content could not be removed')
    }
  }
}
