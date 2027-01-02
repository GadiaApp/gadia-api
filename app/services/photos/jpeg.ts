const MARK = 0xff
const START = 0xd8
const END = 0xd9
const SCAN = 0xda
const COMMENT = 0xfe

/**
 * Says how the colours are written: without it, some photos change their colours
 */
const ADOBE = 0xee

const TABLES = new Set([0xc4, 0xc8, 0xcc])

interface Jpeg {
  content: Buffer
  width: number
  height: number
}

const isFrame = (mark: number) => mark >= 0xc0 && mark <= 0xcf && !TABLES.has(mark)

/**
 * The place, the date and the camera are in these parts, and sometimes a second photo
 */
const isHidden = (mark: number) =>
  mark === COMMENT || (mark > 0xe0 && mark <= 0xef && mark !== ADOBE)

/**
 * The end of what is drawn after the start of a scan
 */
function skipScan(content: Buffer, from: number) {
  let at = from
  while (at + 1 < content.length) {
    const next = content[at + 1]
    const isDrawn = next === 0 || (next >= 0xd0 && next <= 0xd7)
    if (content[at] === MARK && next !== MARK && !isDrawn) return at
    at++
  }
  return null
}

/**
 * Keeps what draws a JPEG image, and nothing that it says besides. Null when it is not one that
 * can be followed from its start to its end: what comes after the end is left out.
 */
export function cleanJpeg(content: Buffer): Jpeg | null {
  if (content[0] !== MARK || content[1] !== START) return null
  const parts = [content.subarray(0, 2)]
  let size = { width: 0, height: 0 }
  let at = 2
  while (at + 3 < content.length || content[at + 1] === END) {
    const mark = content[at + 1]
    if (content[at] !== MARK) return null
    if (mark === END) {
      parts.push(content.subarray(at, at + 2))
      return size.width > 0 ? { content: Buffer.concat(parts), ...size } : null
    }
    const length = content.readUInt16BE(at + 2)
    const end = at + 2 + length
    if (length < 2 || end > content.length) return null
    if (isFrame(mark)) {
      if (length < 7) return null
      size = { height: content.readUInt16BE(at + 5), width: content.readUInt16BE(at + 7) }
    }
    const next = mark === SCAN ? skipScan(content, end) : end
    if (next === null) return null
    if (!isHidden(mark)) parts.push(content.subarray(at, next))
    at = next
  }
  return null
}
