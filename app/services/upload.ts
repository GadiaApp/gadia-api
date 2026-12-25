import type { HttpContext } from '@adonisjs/core/http'

interface Upload {
  name: string
  content: Buffer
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
