import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { HttpContext } from '@adonisjs/core/http'
import { SeveralFiles } from '#exceptions/import_exceptions'
import { withTemporaryFolder } from '#services/temporary_folder'

/**
 * What surrounds a file in its request
 */
const MULTIPART_MARGIN = 1024 * 1024

interface Upload {
  name: string
  content: Buffer
}

/**
 * Receives one large file on the disk, for the time that "use" needs it. What is too large is not kept,
 * and a file that could not be written whole is an error: nobody would know what is missing.
 */
export const receiveFile = <Result>(
  { request }: HttpContext,
  field: string,
  maxBytes: number,
  TooLarge: new () => Error,
  use: (file: { name: string; path: string; size: number }) => Promise<Result>
): Promise<Result> =>
  withTemporaryFolder(async (folder) => {
    const file = { name: '', path: join(folder, 'file'), size: 0 }
    const failures: unknown[] = []
    let count = 0
    if (request.is(['multipart/form-data'])) {
      request.multipart.onFile('*', {}, async (part, report) => {
        count++
        if (count > 1 || part.name !== field) {
          part.resume()
          return
        }
        file.name = part.filename ?? ''
        const counted = async function* () {
          for await (const chunk of part) {
            report(chunk)
            file.size += chunk.length
            if (file.size <= maxBytes) yield chunk
          }
        }
        await pipeline(counted, createWriteStream(file.path)).catch((error: unknown) => {
          failures.push(error)
          part.resume()
        })
      })
      await request.multipart.process({ limit: maxBytes + MULTIPART_MARGIN })
    }
    if (file.size > maxBytes) throw new TooLarge()
    if (failures.length > 0) throw failures[0]
    if (count > 1) throw new SeveralFiles()
    return use(file)
  })

/**
 * Reads the file sent in a field, in memory only: nothing is written before it
 * is accepted, and what is too large is not kept. Each piece is reported, so the
 * request still has a limit. Empty without any file.
 */
export async function readUpload(
  { request }: HttpContext,
  field: string,
  maxBytes: number,
  TooLarge: new () => Error
): Promise<Upload> {
  const upload: Upload = { name: '', content: Buffer.alloc(0) }
  if (!request.is(['multipart/form-data'])) return upload

  const chunks: Buffer[] = []
  let size = 0
  request.multipart.onFile(field, {}, async (part, report) => {
    upload.name = part.filename ?? ''
    for await (const chunk of part) {
      report(chunk)
      size += chunk.length
      if (size <= maxBytes) chunks.push(chunk)
    }
  })
  await request.multipart.process()
  if (size > maxBytes) throw new TooLarge()
  return { ...upload, content: Buffer.concat(chunks) }
}
