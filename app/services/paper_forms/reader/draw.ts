import { crc32, deflateSync } from 'node:zlib'
import { type Ink, inkAt } from './ink.ts'
import { PIXELS_PER_MM } from './limits.ts'
import { type Transform, warp } from './transforms.ts'

const SHEET_MM = { width: 210, height: 297 }

/**
 * Enough to see the smallest mark in a box of 5 mm
 */
const DPI = 150
const BITS = 4
const SHADES = 2 ** BITS - 1
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

/**
 * The place of a page that could not be straightened: as it came
 */
export const AS_IT_CAME: Transform = [PIXELS_PER_MM, 0, 0, 0, PIXELS_PER_MM, 0]

function chunk(type: string, body: Buffer): Buffer {
  const content = Buffer.concat([Buffer.from(type, 'latin1'), body])
  const size = Buffer.alloc(4)
  size.writeUInt32BE(body.length)
  const check = Buffer.alloc(4)
  check.writeUInt32BE(crc32(content))
  return Buffer.concat([size, content, check])
}

/**
 * Draws a sheet for a person, straight and on white paper, as a PNG of 16 shades. A place in
 * millimetres is at the same place on the picture, whatever the copier did.
 */
export function drawPage(ink: Ink, place: Transform): Buffer {
  const width = Math.round((SHEET_MM.width / 25.4) * DPI)
  const height = Math.round((SHEET_MM.height / 25.4) * DPI)
  const stride = Math.ceil((width * BITS) / 8)
  const rows = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const value = inkAt(ink, warp(place, [((x + 0.5) * 25.4) / DPI, ((y + 0.5) * 25.4) / DPI]))
      const shade = Math.round((1 - value) * SHADES)
      rows[y * (stride + 1) + 1 + (x >> 1)] |= x % 2 === 0 ? shade << BITS : shade
    }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = BITS
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
