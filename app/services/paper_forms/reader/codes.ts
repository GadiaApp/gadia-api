import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import { parseCode } from '../sheet_number.ts'
import type { Picture } from './ink.ts'
import type { Point } from './transforms.ts'

/**
 * The number of a sheet, and the corners of its QR code: top left, top right, bottom right and
 * bottom left as they were printed, whatever the way the page was turned
 */
export interface Code {
  number: string
  corners: Point[]
}

/**
 * Two codes for each sheet, and two sheets at most on a page
 */
const MOST_CODES = 4

/**
 * Without this file, the library downloads its program from a public server
 */
export async function loadCodeReader() {
  const file = fileURLToPath(import.meta.resolve('zxing-wasm/reader/zxing_reader.wasm'))
  const { buffer } = new Uint8Array(await readFile(file))
  await prepareZXingModule({ overrides: { wasmBinary: buffer }, fireImmediately: true })
}

function toColours({ width, height, data }: Picture) {
  const colours = new Uint32Array(data.length)
  for (const [index, value] of data.entries()) colours[index] = 0xff000000 | (value * 0x010101)
  return { width, height, data: new Uint8ClampedArray(colours.buffer), colorSpace: 'srgb' as const }
}

/**
 * Finds our codes on a page. Those of other documents are left out.
 */
export async function readCodes(picture: Picture): Promise<Code[]> {
  const found = await readBarcodes(toColours(picture) as Parameters<typeof readBarcodes>[0], {
    formats: ['QRCode'],
    tryHarder: true,
    tryInvert: false,
    maxNumberOfSymbols: MOST_CODES,
  })
  return found.flatMap(({ text, position }) => {
    const number = parseCode(text)
    const { topLeft, topRight, bottomRight, bottomLeft } = position
    const corners = [topLeft, topRight, bottomRight, bottomLeft].map(({ x, y }): Point => [x, y])
    return number ? [{ number, corners }] : []
  })
}
