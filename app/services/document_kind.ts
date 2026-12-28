import { imageTypeOf } from '#services/image_kind'

const EXTENSIONS = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
} as const

type DocumentType = keyof typeof EXTENSIONS

/**
 * Reads the type of a document in its first bytes, as its name can lie
 */
export function documentTypeOf(content: Buffer): DocumentType | null {
  if (content.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf'
  return imageTypeOf(content)
}

export const extensionOf = (type: string) => EXTENSIONS[type as DocumentType]
