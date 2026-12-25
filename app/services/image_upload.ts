import type { HttpContext } from '@adonisjs/core/http'
import { ImageTooLarge } from '#exceptions/school_exceptions'

const MAX_BYTES = 1024 * 1024

/**
 * Reads the file sent in a field, in memory only: nothing is written before it
 * is accepted, and what is too large is not kept. Each piece is reported, so the
 * request still has a limit. Empty without any file.
 */
export async function readImage({ request }: HttpContext, field: string): Promise<Buffer> {
  if (!request.is(['multipart/form-data'])) return Buffer.alloc(0)

  const chunks: Buffer[] = []
  let size = 0
  request.multipart.onFile(field, {}, async (part, report) => {
    for await (const chunk of part) {
      report(chunk)
      size += chunk.length
      if (size <= MAX_BYTES) chunks.push(chunk)
    }
  })
  await request.multipart.process()
  if (size > MAX_BYTES) throw new ImageTooLarge()
  return Buffer.concat(chunks)
}
