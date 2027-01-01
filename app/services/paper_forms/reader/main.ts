import { text } from 'node:stream/consumers'
import type { PageReading, SheetZone } from '#contracts/paper_forms'
import { loadCodeReader } from './codes.ts'
import { openPages, ScanFailure } from './pages.ts'
import { readPage } from './read_page.ts'

/**
 * Program of its own, that reads one scan. It is started by "read_scan" with no secret and nearly no
 * rights, because the file can be hostile. It receives the expected sheets on its input, and writes one
 * line for each page.
 *
 * Node runs it without any translator, in the tests as in production: so this folder names its files
 * with their extension, and only uses the types of TypeScript.
 */
export interface ReaderRequest {
  file: string
  mostPages: number
  layouts: SheetZone[][]

  /**
   * Index of the layout of each expected sheet, by its number
   */
  sheets: Record<string, number>
}

/**
 * The number of pages comes first. A picture is a PNG, written in base 64.
 */
export type ReaderLine =
  | { count: number }
  | { reading: PageReading; picture: string | null }
  | { problem: ScanFailure['problem'] }
  | 'end'

const write = (line: ReaderLine) =>
  new Promise<void>((resolve) => process.stdout.write(`${JSON.stringify(line)}\n`, () => resolve()))

const { file, mostPages, layouts, sheets }: ReaderRequest = JSON.parse(await text(process.stdin))
const known = new Map(Object.entries(sheets))
const findZones = (number: string) => layouts[known.get(number) ?? -1]

/**
 * A file that asks for more memory than allowed stops the program of the library, not Node. Any other
 * failure of a library comes from a damaged file.
 */
function problemOf(error: unknown): ScanFailure['problem'] | null {
  if (error instanceof ScanFailure) return error.problem
  if (error instanceof RangeError) return 'too_heavy'
  if (!(error instanceof Error) || error.name !== 'RuntimeError') return null
  return /abort|memory/i.test(error.message) ? 'too_heavy' : 'broken'
}

try {
  await loadCodeReader()
  let page = 0
  const { count, pages } = await openPages(file, mostPages)
  await write({ count })
  for await (const scanned of pages) {
    page++
    if (scanned) {
      const { reading, picture } = await readPage(scanned, page, findZones)
      await write({ reading, picture: picture?.toString('base64') ?? null })
      continue
    }
    const reading: PageReading = { page, status: 'unreadable', reason: 'size', number: null }
    await write({ reading, picture: null })
  }
  await write('end')
} catch (error) {
  const problem = problemOf(error)
  if (!problem) throw error
  await write({ problem })
}
