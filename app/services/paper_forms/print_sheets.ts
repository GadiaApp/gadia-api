import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import app from '@adonisjs/core/services/app'
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer'
import type { AnswerRule, SheetZone } from '#contracts/paper_forms'
import { describeRule } from '#services/paper_forms/rules'
import { shortNumber, writeCode } from '#services/paper_forms/sheet_number'
import { askTypst, compileTypst, type Logo, withTypstFolder, writeLogo } from '#services/typst'

/**
 * Most lines of answers on one page: more of them would cover the signature
 */
const MOST_ROWS = { normal: 8, large: 10 }

/**
 * Up to here, the answers in ordinary letters are in a single column
 */
const MOST_SINGLE = 4

export interface PrintedOption {
  id: string
  label: string

  /**
   * Under the other answers, with a heading: it is ticked alone
   */
  isSeries?: boolean
}

/**
 * Whether these answers hold on a page, counted as the sheet draws them
 */
export function holdsOnPage(options: PrintedOption[], isLarge: boolean) {
  const series = options.filter((one) => one.isSeries).length
  const others = options.length - series
  const isSingle = isLarge || others <= MOST_SINGLE
  const rows = isSingle ? others : Math.ceil(others / 2)
  const seriesRows = series === 0 ? 0 : 1 + (isLarge ? series : Math.ceil(series / 2))
  return rows + seriesRows <= MOST_ROWS[isLarge ? 'large' : 'normal']
}

const ZONES = 'query(<zone>).map(one => one.value)'

export interface PrintedForm {
  school: string
  letterhead: string[]
  title: string
  question: string
  rule: AnswerRule

  /**
   * Asks a guardian to sign. An anonymous sheet never does: a signature is a name.
   */
  isSigned: boolean

  /**
   * Who takes the sheet back and until when, in a whole sentence
   */
  giveBack: string | null
}

export interface PrintedSheet {
  number: string

  /**
   * Nobody on an anonymous sheet
   */
  recipient: { name: string; className: string } | null
  options: PrintedOption[]
  isLarge: boolean
}

interface PrintOptions {
  /**
   * Starts with a page for the person who scans the pile
   */
  hasGuide?: boolean
}

/**
 * A hundredth of a millimetre is enough, and does not change with the version of Typst
 */
const roundPlace = ({ x, y, width, height }: Omit<SheetZone, 'kind' | 'name'>) => {
  const round = (value: number) => Math.round(value * 100) / 100
  return { x: round(x), y: round(y), width: round(width), height: round(height) }
}

/**
 * Without this file, the library downloads its program from a public server
 */
async function loadWriter() {
  const file = fileURLToPath(import.meta.resolve('zxing-wasm/writer/zxing_writer.wasm'))
  const { buffer } = new Uint8Array(await readFile(file))
  await prepareZXingModule({ overrides: { wasmBinary: buffer }, fireImmediately: true })
}

/**
 * Draws the black squares of a QR code as one shape: between two shapes, some printers leave a line.
 */
async function drawCode(number: string) {
  const text = writeCode(number)
  const { symbol, error } = await writeBarcode(text, { format: 'QRCode', options: 'ecLevel=Q' })
  if (error) throw new Error('The QR code of a sheet cannot be drawn')
  const { width, data } = symbol
  const squares = [...data.keys()].filter((index) => data[index] === 0)
  const path = squares.map((index) => `M${index % width} ${Math.floor(index / width)}h1v1h-1z`)
  const size = `viewBox="0 0 ${width} ${width}" width="${width}" height="${width}"`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" ${size}><path d="${path.join('')}"/></svg>`
  return { modules: width, svg }
}

/**
 * Writes what Typst needs in a folder, and lets "make" ask for a file.
 */
async function withSheets<Result>(
  form: PrintedForm,
  sheets: PrintedSheet[],
  logo: Logo | null,
  hasGuide: boolean,
  make: (folder: string) => Promise<Result>
): Promise<Result> {
  for (const { options, isLarge } of sheets)
    if (!holdsOnPage(options, isLarge)) throw new Error('This sheet has too many answers')
  await loadWriter()
  return withTypstFolder(async (folder) => {
    const pages = await Promise.all(
      sheets.map(async (sheet) => ({
        ...sheet,
        short: shortNumber(sheet.number),
        code: await drawCode(sheet.number),
      }))
    )
    const data = {
      ...{ ...form, hasGuide },
      logo: await writeLogo(folder, logo),
      instruction: describeRule(form.rule),
      sheets: pages,
    }
    await writeFile(join(folder, 'sheets.json'), JSON.stringify(data))
    for (const file of ['sheet.typ', 'gadia.svg'])
      await copyFile(app.makePath('resources/forms', file), join(folder, file))
    return make(folder)
  })
}

/**
 * Makes one PDF with a page for each sheet, and says where its zones are: Typst itself gives these
 * places, so the sheet and its reader cannot disagree.
 */
export const printSheets = (
  form: PrintedForm,
  sheets: PrintedSheet[],
  logo: Logo | null,
  { hasGuide = false }: PrintOptions = {}
) =>
  withSheets(form, sheets, logo, hasGuide, async (folder) => {
    await compileTypst(folder, 'sheet.typ', 'sheets.pdf')
    const places = await askTypst<(SheetZone & { sheet: number })[]>(folder, 'sheet.typ', ZONES)
    const zones: SheetZone[][] = sheets.map(() => [])
    for (const { sheet, kind, name, ...place } of places)
      zones[sheet].push({ kind, name, ...roundPlace(place) })
    return { pdf: await readFile(join(folder, 'sheets.pdf')), zones }
  })

/**
 * Draws one sheet for a screen, exactly as it would be printed.
 */
export const drawSheet = (form: PrintedForm, sheet: PrintedSheet, logo: Logo | null) =>
  withSheets(form, [sheet], logo, false, async (folder) => {
    await compileTypst(folder, 'sheet.typ', 'sheet.svg')
    return readFile(join(folder, 'sheet.svg'), 'utf8')
  })
