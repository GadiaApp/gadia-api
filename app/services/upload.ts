import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { HttpContext } from '@adonisjs/core/http'

/**
 * What surrounds a file in its request
 */
const MULTIPART_MARGIN = 1024 * 1024

interface Upload {
  name: string
  content: Buffer
}

/**
 * Receives a large file on the disk, for the time that "use" needs it. What is too large is not kept.
 */
export async function receiveFile<Result>(
  { request }: HttpContext,
  field: string,
  maxBytes: number,
  TooLarge: new () => Error,
  use: (file: { name: string; path: string; size: number }) => Promise<Result>
): Promise<Result> {
  const folder = await mkdtemp(join(tmpdir(), 'gadia-upload-'))
  const file = { name: '', path: join(folder, 'file'), size: 0 }
  try {
    if (request.is(['multipart/form-data'])) {
      request.multipart.onFile(field, {}, async (part, report) => {
        file.name = part.filename ?? ''
        const counted = async function* () {
          for await (const chunk of part) {
            report(chunk)
            file.size += chunk.length
            if (file.size <= maxBytes) yield chunk
          }
        }
        await pipeline(counted, createWriteStream(file.path))
      })
      await request.multipart.process({ limit: maxBytes + MULTIPART_MARGIN })
    }
    if (file.size > maxBytes) throw new TooLarge()
    return await use(file)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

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
