import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import type { SheetZone } from '#contracts/paper_forms'
import type { Picture } from '#services/paper_forms/reader/ink'
import { DPI, PIXELS_PER_MM } from '#services/paper_forms/reader/limits'
import { openPages } from '#services/paper_forms/reader/pages'

const A4_POINTS = [595.28, 841.89]
const WHITE = 255

/**
 * Keeps a file for the time of a test.
 */
export async function withFile<Result>(content: Buffer, use: (file: string) => Promise<Result>) {
  const folder = await mkdtemp(join(tmpdir(), 'gadia-scan-'))
  try {
    const file = join(folder, 'scan.pdf')
    await writeFile(file, content)
    return await use(file)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/**
 * Draws the pages of a PDF, to write on them.
 */
export const drawPages = (pdf: Buffer): Promise<Picture[]> =>
  withFile(pdf, async (file) => {
    const pages: Picture[] = []
    const opened = await openPages(file, 100)
    for await (const page of opened.pages) if (page) pages.push(page)
    return pages
  })

export const blankPage = (): Picture => {
  const [width, height] = A4_POINTS.map((side) => Math.round((side * DPI) / 72))
  return { width, height, data: new Uint8Array(width * height).fill(WHITE) }
}

/**
 * Changes the points of a place, in millimetres. Each one is given from 0 to 1 in both directions.
 */
function paint(
  { width, data }: Picture,
  { x, y, width: wide, height }: Omit<SheetZone, 'kind' | 'name'>,
  change: (value: number, across: number, down: number) => number
) {
  const [left, top, right, bottom] = [x, y, x + wide, y + height].map((side) =>
    Math.round(side * PIXELS_PER_MM)
  )
  for (let row = top; row < bottom; row++)
    for (let column = left; column < right; column++) {
      const index = row * width + column
      const [across, down] = [(column - left) / (right - left), (row - top) / (bottom - top)]
      data[index] = change(data[index], across, down)
    }
}

const PEN = 40
const PENCIL = 110

const around = ({ x, y, width, height }: SheetZone, margin: number) => ({
  ...{ x: x - margin, y: y - margin },
  ...{ width: width + 2 * margin, height: height + 2 * margin },
})

/**
 * What a hand does to a box
 */
export const GESTURES = {
  blacken: (page: Picture, box: SheetZone) => paint(page, box, () => PEN),
  pencil: (page: Picture, box: SheetZone) => paint(page, box, () => PENCIL),
  half: (page: Picture, box: SheetZone) =>
    paint(page, box, (value, across) => (across < 0.55 ? PEN : value)),
  cross: (page: Picture, box: SheetZone) =>
    paint(page, box, (value, across, down) =>
      Math.min(Math.abs(across - down), Math.abs(1 - across - down)) < 0.1 ? PEN : value
    ),
  whiten: (page: Picture, box: SheetZone) => paint(page, around(box, 0.8), () => WHITE),
  whitenBadly: (page: Picture, box: SheetZone) =>
    paint(page, around(box, 0.2), (value, across) => (across < 0.45 ? WHITE : value)),
  rubBadly: (page: Picture, box: SheetZone) =>
    paint(page, box, (value) => WHITE - (WHITE - value) * 0.35),
  sign: (page: Picture, frame: SheetZone) =>
    paint(page, frame, (value, across, down) =>
      Math.abs(down - 0.5 - 0.3 * Math.sin(20 * across)) < 0.03 ? PEN : value
    ),
  stain: (page: Picture, code: SheetZone) => paint(page, code, () => PEN),
}

export interface CopierWay {
  degrees?: number
  scale?: number

  /**
   * Grey of the white paper once copied
   */
  paper?: number
}

/**
 * The page as a copier gives it back: turned, shrunk and grey.
 */
export function copyPage(page: Picture, { degrees = 0, scale = 1, paper = WHITE }: CopierWay) {
  const { width, height, data } = page
  const turn = (degrees * Math.PI) / 180
  const [cos, sin] = [Math.cos(turn) / scale, Math.sin(turn) / scale]
  const copied = new Uint8Array(data.length).fill(paper)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [aside, down] = [x - width / 2, y - height / 2]
      const column = Math.round(cos * aside + sin * down + width / 2)
      const row = Math.round(cos * down - sin * aside + height / 2)
      if (column < 0 || row < 0 || column >= width || row >= height) continue
      copied[y * width + x] = (data[row * width + column] * paper) / WHITE
    }
  return { width, height, data: copied }
}

const toBits = ({ width, height, data }: Picture) => {
  const stride = Math.ceil(width / 8)
  const bits = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[y * width + x] >= 128) bits[y * stride + Math.floor(x / 8)] |= 128 >> (x % 8)
  return bits
}

interface ScanShape {
  isGrey?: boolean
  size?: number[]

  /**
   * Some copiers cut each page into strips
   */
  strips?: number
}

/**
 * One PDF made of pictures only, as a copier does.
 */
export function makeScan(
  pages: Picture[],
  { isGrey = true, size: [wide, high] = A4_POINTS, strips = 1 }: ScanShape = {}
): Buffer {
  const parts = ['%PDF-1.4\n']
  const places: number[] = []
  const add = (text: string) => {
    places.push(Buffer.byteLength(parts.join(''), 'latin1'))
    parts.push(`${places.length} 0 obj\n${text}\nendobj\n`)
  }
  const stream = (head: string, body: Buffer) =>
    `<< ${head} /Length ${body.length} >>\nstream\n${body.toString('latin1')}\nendstream`
  const perPage = 2 + strips
  const kids = pages.map((_, index) => `${3 + perPage * index} 0 R`)
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${kids.join(' ')}] >>`)
  const order = Array.from({ length: strips }, (_, index) => index)
  for (const { width, height, data } of pages) {
    const next = places.length + 2
    const images = order.map((strip) => `/I${strip} ${next + 1 + strip} 0 R`).join(' ')
    const resources = `/Resources << /XObject << ${images} >> >>`
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wide} ${high}] /Contents ${next} 0 R ${resources} >>`
    )
    const edges = [...order, strips].map((strip) => Math.round((strip * height) / strips))
    const drawing = order.map((strip) => {
      const [top, bottom] = [edges[strip], edges[strip + 1]].map((row) => high * (1 - row / height))
      return `q ${wide} 0 0 ${top - bottom} 0 ${bottom} cm /I${strip} Do Q`
    })
    add(stream('', Buffer.from(drawing.join('\n'))))
    for (const strip of order) {
      const rows = { width, height: edges[strip + 1] - edges[strip] }
      const part = { ...rows, data: data.subarray(edges[strip] * width, edges[strip + 1] * width) }
      const size = `/Width ${width} /Height ${rows.height} /BitsPerComponent ${isGrey ? 8 : 1}`
      const body = deflateSync(isGrey ? part.data : toBits(part), { level: 1 })
      const look = '/ColorSpace /DeviceGray /Filter /FlateDecode'
      add(stream(`/Type /XObject /Subtype /Image ${size} ${look}`, body))
    }
  }
  const start = Buffer.byteLength(parts.join(''), 'latin1')
  const table = places.map((place) => `${String(place).padStart(10, '0')} 00000 n \n`).join('')
  const count = places.length + 1
  parts.push(`xref\n0 ${count}\n0000000000 65535 f \n${table}`)
  parts.push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
  return Buffer.from(parts.join(''), 'latin1')
}
