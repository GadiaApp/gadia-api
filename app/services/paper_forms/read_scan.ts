import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import type { PageReading, ScanProblem, SheetZone } from '#contracts/paper_forms'
import type { ReaderLine, ReaderRequest } from '#services/paper_forms/reader/main'

const MEGABYTE = 1024 * 1024

export const MOST_SCAN_BYTES = 100 * MEGABYTE

/**
 * What one scan can use. The reader needs about 270 MB, and then twice the size of the file: the
 * worker has to have 1 GB.
 */
const LIMITS = {
  mostBytes: MOST_SCAN_BYTES,
  mostPages: 1000,
  silenceMs: 30_000,
  longestMs: 15 * 60_000,
  memoryBytes: 700 * MEGABYTE,
  memoryCheckMs: 200,
}

export type ScanLimits = typeof LIMITS

/**
 * This file cannot be read. What the person has to change depends on the problem.
 */
export class ScanRefused extends Error {
  constructor(readonly problem: ScanProblem) {
    super(`The scan was refused: ${problem}`)
  }
}

/**
 * Most memory of each library, in pages of 64 kB: 512 MB. A hostile file fills the memory much faster
 * than anybody can watch it, so this limit comes first.
 */
const WASM_PAGES = 8192

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const EXTENSION = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
const READER = 'app/services/paper_forms/reader/main'
const READABLE = [
  'app/services/paper_forms',
  'node_modules/@hyzyla/pdfium',
  'node_modules/zxing-wasm',
  'package.json',
]

/**
 * Starts the reader without the settings of the server, hence without its secrets. Node only lets it
 * read its own code, its two libraries and the scan. It refuses it any writing and any other program.
 */
function start(file: string) {
  const rights = [...READABLE.map((path) => `${ROOT}${path}`), file]
  return spawn(
    process.execPath,
    [
      '--permission',
      ...rights.map((path) => `--allow-fs-read=${path}`),
      '--max-old-space-size=256',
      `--wasm-max-mem-pages=${WASM_PAGES}`,
      `${ROOT}${READER}.${EXTENSION}`,
    ],
    { cwd: ROOT, env: {}, stdio: ['pipe', 'pipe', 'pipe'] }
  )
}

/**
 * The error that stopped the reader, without the rest of what it wrote
 */
const describeFailure = (complaint: string) =>
  complaint
    .split('\n')
    .find((line) => /^\w*Error\b/.test(line))
    ?.slice(0, 200) ?? 'unknown error'

/**
 * Linux says how much memory a process holds. Elsewhere, this limit does not apply.
 */
async function memoryOf({ pid }: ChildProcess): Promise<number> {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '')
  return Number(/^VmRSS:\s+(\d+) kB$/m.exec(status)?.[1] ?? 0) * 1024
}

/**
 * Stops a reader that says nothing for too long, or that takes too much memory. Its silence does not
 * count while the worker uses what it said. When the whole server lacks memory, the system stops the
 * reader first, and not the worker: this says nothing of the file, which is read again later.
 */
function guard(child: ChildProcess, limits: ScanLimits) {
  const { silenceMs, longestMs, memoryBytes, memoryCheckMs } = limits
  let isLate = false
  let isHeavy = false
  const stop = () => child.kill('SIGKILL')
  const stopLate = () => {
    isLate = true
    stop()
  }
  let silence = setTimeout(stopLate, silenceMs)
  const whole = setTimeout(stopLate, longestMs)
  const memory = setInterval(async () => {
    if ((await memoryOf(child)) <= memoryBytes) return
    isHeavy = true
    stop()
  }, memoryCheckMs)
  writeFile(`/proc/${child.pid}/oom_score_adj`, '1000').catch(() => undefined)
  return {
    pause: () => clearTimeout(silence),
    listen: () => {
      silence = setTimeout(stopLate, silenceMs)
    },
    isLate: () => isLate,
    isHeavy: () => isHeavy,
    end: () => {
      clearTimeout(silence)
      clearTimeout(whole)
      clearInterval(memory)
      stop()
    },
  }
}

/**
 * A reader that was stopped can leave half a line
 */
function parseLine(answer: string): ReaderLine | null {
  try {
    return JSON.parse(answer)
  } catch {
    return null
  }
}

export interface ScannedPage {
  reading: PageReading

  /**
   * The page as a PNG, straight when its sheet was found
   */
  picture: Buffer | null

  /**
   * How many pages the whole file has
   */
  count: number
}

/**
 * Reads the pages of a PDF made by a copier, one after the other. The file can be hostile: another
 * process opens it. Stopping to ask for pages stops this process.
 *
 * @param zonesOf zones of each expected sheet, by its number. Sheets with the same zones share them.
 */
export async function* readScan(
  file: string,
  zonesOf: Map<string, SheetZone[]>,
  limits: Partial<ScanLimits> = {}
): AsyncGenerator<ScannedPage> {
  const all = { ...LIMITS, ...limits }
  const { size } = await stat(file)
  if (size > all.mostBytes) throw new ScanRefused('too_heavy')
  const layouts = [...new Set(zonesOf.values())]
  const places = new Map(layouts.map((zones, index) => [zones, index]))
  const request: ReaderRequest = {
    ...{ file, mostPages: all.mostPages, layouts },
    sheets: Object.fromEntries([...zonesOf].map(([number, zones]) => [number, places.get(zones)!])),
  }
  const child = start(file)
  const ended = once(child, 'close')
  const complaint = text(child.stderr)
  for (const later of [ended, complaint]) later.catch(() => undefined)
  const { pause, listen, isLate, isHeavy, end } = guard(child, all)
  child.stdin.on('error', () => undefined)
  child.stdin.end(JSON.stringify(request))
  let count = 0
  try {
    for await (const answer of createInterface({ input: child.stdout })) {
      pause()
      const line = parseLine(answer)
      if (!line) break
      if (line === 'end') return
      if ('problem' in line) throw new ScanRefused(line.problem)
      if ('count' in line) count = line.count
      else {
        const picture = line.picture ? Buffer.from(line.picture, 'base64') : null
        yield { reading: line.reading, picture, count }
      }
      listen()
    }
    const [code, signal] = await ended
    if (isLate()) throw new Error('The reader of scans took too long')
    if (signal === 'SIGKILL' && !isHeavy())
      throw new Error('The system stopped the reader of scans, often for want of memory')
    if (code === null) throw new ScanRefused('too_heavy')
    throw new Error(`The reader of scans has failed: ${describeFailure(await complaint)}`)
  } finally {
    end()
    await ended
  }
}
