import { parse } from 'csv-parse/sync'
import { FileEmpty, FileTooLong, FileUnreadable } from '#exceptions/import_exceptions'

export const MAX_ROWS = 20_000
export const MAX_COLUMNS = 60

/**
 * The first one found in the headers wins: an address often holds commas, but
 * hardly ever a semicolon.
 */
const DELIMITERS = [';', '\t', ',']

export interface CsvRow {
  /**
   * Where it starts in the file, as a text editor counts
   */
  line: number
  values: string[]

  /**
   * Has too few or too many values: nobody can tell which one is missing
   */
  isBroken?: true
}

interface ParsedRecord {
  record: string[]
  raw: string
  info: { lines: number }
}

const countBreaks = (text: string) => text.split('\n').length - 1

/**
 * Former software and Excel still write Windows-1252. Any text is valid there,
 * so UTF-8 is tried first.
 */
function decode(content: Uint8Array) {
  if (content.includes(0)) throw new FileUnreadable()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(content)
  } catch {
    return new TextDecoder('windows-1252').decode(content)
  }
}

function findDelimiter(text: string) {
  const [first = ''] = text.trimStart().split(/\r?\n/, 1)
  const headers = first.replaceAll(/"[^"]*"/g, '')
  return DELIMITERS.find((mark) => headers.includes(mark)) ?? ','
}

function parseRecords(text: string): ParsedRecord[] {
  try {
    return parse(text, {
      delimiter: findDelimiter(text),
      info: true,
      raw: true,
      relax_column_count: true,
      skip_empty_lines: true,
      to: MAX_ROWS + 2,
      trim: true,
    }) as unknown as ParsedRecord[]
  } catch {
    throw new FileUnreadable()
  }
}

/**
 * Spreadsheets often add empty values at the end of a line.
 */
function dropEmptyEnd(values: string[], length: number) {
  const kept = [...values]
  while (kept.length > length && kept.at(-1) === '') kept.pop()
  return kept
}

/**
 * Reads the text of a CSV file, without knowing what it is about. Lines without
 * any value are left out.
 */
export function readCsv(content: Uint8Array): { headers: string[]; rows: CsvRow[] } {
  const [first, ...others] = parseRecords(decode(content))
  if (!first || others.length === 0) throw new FileEmpty()
  const headers = dropEmptyEnd(first.record, 1)
  if (headers.length > MAX_COLUMNS || others.length > MAX_ROWS) throw new FileTooLong()

  const rows = others
    .filter(({ record }) => record.some((value) => value !== ''))
    .map(({ record, raw, info }): CsvRow => {
      const values = dropEmptyEnd(record, headers.length)
      const line = info.lines - countBreaks(raw.trim())
      return values.length === headers.length ? { line, values } : { line, values, isBroken: true }
    })
  if (rows.length === 0) throw new FileEmpty()
  return { headers, rows }
}
