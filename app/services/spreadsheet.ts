/**
 * What a cell of an exported list can hold
 */
export type CellValue = string | number | null

/**
 * A cell that starts like this is read as a formula by Excel or LibreOffice,
 * even after spaces or invisible characters. The wide signs of the Asian keyboards count too.
 */
const FORMULA = /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]|^[\t\r\n]/u

/**
 * The same after a separator inside a cell: a spreadsheet that expects commas
 * would cut the cell there.
 */
const INNER_FORMULA = /(?<=[^])([,;\t\r\n][\s"\p{Cc}\p{Cf}]*)(?=[=+\-@＝＋－＠])/gu

const quote = (text: string) => `"${text.replaceAll('"', '""')}"`

/**
 * A name typed by somebody must never run anything on the computer of a
 * colleague: the apostrophe makes the cell a text.
 */
function writeCell(value: CellValue) {
  if (typeof value === 'number') return quote(String(value))
  const text = (value ?? '').replace(INNER_FORMULA, "$1'")
  return quote(FORMULA.test(text) ? `'${text}` : text)
}

/**
 * Writes a table that Excel and LibreOffice open with its accents and its
 * columns: semicolons, and the mark of UTF-8 at the start.
 */
export function writeSpreadsheet(rows: CellValue[][]) {
  return `\uFEFF${rows.map((row) => `${row.map(writeCell).join(';')}\r\n`).join('')}`
}

/**
 * "06 39 98 14 79", from "+33639981479". A number that starts with "+" would be
 * taken for a formula, and one without spaces would lose its first zero.
 */
export function writePhone(phone: string | null) {
  const digits = (phone ?? '').replace(/[\s.\-()\u00A0\u202F]/g, '')
  const national = /^(?:\+33|0033)0?(\d{9})$/.exec(digits)?.[1] ?? /^0(\d{9})$/.exec(digits)?.[1]
  if (national) return `0${national}`.replace(/(\d{2})(?=\d)/g, '$1 ')
  if (/^\+\d+$/.test(digits)) return phone!.trim().replace('+', '00 ')
  return phone
}

/**
 * On one line: a cell of several lines makes a list hard to sort
 */
export const writeAddress = (address: string | null) =>
  address
    ?.split(/\s*[\r\n]+\s*/)
    .filter(Boolean)
    .join(', ') ?? null
