type ImageType = 'image/png' | 'image/jpeg' | 'image/webp'

const startsWith = (content: Buffer, hex: string, at = 0) =>
  content.subarray(at, at + hex.length / 2).toString('hex') === hex

/**
 * Reads the type of an image in its first bytes: its name and what the browser
 * says about it can be wrong. An SVG is not accepted, as it can hold scripts.
 */
export function imageTypeOf(content: Buffer): ImageType | null {
  if (startsWith(content, '89504e470d0a1a0a')) return 'image/png'
  if (startsWith(content, 'ffd8ff')) return 'image/jpeg'
  if (startsWith(content, '52494646') && startsWith(content, '57454250', 8)) return 'image/webp'
  return null
}
