import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { PageReading, ScanProblem } from '#contracts/paper_forms'
import { FormClosed, NothingToPrint } from '#exceptions/form_exceptions'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import ReadFormScanJob from '#jobs/read_form_scan_job'
import Form from '#models/form'
import FormPage from '#models/form_page'
import FormScan from '#models/form_scan'
import FormSheet from '#models/form_sheet'
import { bulkInsert } from '#services/bulk_insert'
import FileService from '#services/file_service'
import { readScan, ScanRefused } from '#services/paper_forms/read_scan'
import { takePage, takePicture } from '#services/paper_forms/sheet_answers'
import { inTransaction } from '#services/queue_service'
import { lockRow } from '#services/structure_change'
import { withTemporaryFolder } from '#services/temporary_folder'

/**
 * Shorter than the time that the queue gives to a job
 */
const LONGEST_MS = 18 * 60_000

/**
 * The progress is written once for so many pages
 */
const PAGES_PER_STEP = 5

/**
 * Keeps a scan, and asks the worker to read it.
 */
export async function addScan(
  formId: string,
  file: { name: string; path: string },
  authorId: string,
  trx: TransactionClientContract
) {
  const form = await lockRow(Form, formId, trx)
  if (!form.printedAt) throw new NothingToPrint()
  if (form.closedAt) throw new FormClosed()
  const info = { name: 'form-scan', contentType: 'application/pdf' }
  const stored = await new FileService().storeFrom(file.path, info, trx)
  const scan = await FormScan.create(
    {
      ...{ formId, authorId, fileId: stored.id, name: file.name || 'scan.pdf' },
      ...{ state: 'reading', pagesRead: 0 },
    },
    { client: trx }
  )
  await ReadFormScanJob.dispatch({ scanId: scan.id }).with(inTransaction(trx))
  return scan
}

/**
 * Reads again a file that Gadia could not read, for a reason that is not in the file.
 */
export async function retryScan(id: string, trx: TransactionClientContract) {
  const scan = await lockRow(FormScan, id, trx)
  if (scan.state !== 'failed' || !scan.fileId) throw new ChangedMeanwhile()
  await scan.merge({ state: 'reading', pagesRead: 0 }).save()
  await ReadFormScanJob.dispatch({ scanId: id }).with(inTransaction(trx))
  return scan
}

interface Received {
  reading: PageReading
  imageId: string | null
}

/**
 * Reads the whole file before anything is kept. The pictures already wait on the disk, where they are
 * erased by themselves if this does not end well.
 */
async function readPages(scan: FormScan): Promise<Received[]> {
  const files = new FileService()
  const form = await Form.findOrFail(scan.formId)
  const sheets = await FormSheet.query().where('formId', form.id)
  const { normal, large } = form.zones!
  const zonesOf = new Map(
    sheets.map(({ number, isLarge }) => [number, isLarge ? (large ?? normal) : normal])
  )
  return withTemporaryFolder(async (folder) => {
    const path = join(folder, 'scan.pdf')
    await pipeline(await files.read(scan.fileId!), createWriteStream(path))
    const received: Received[] = []
    const limits = { longestMs: LONGEST_MS }
    for await (const { reading, picture, count } of readScan(path, zonesOf, limits)) {
      const image =
        picture && (await files.prepare(picture, { name: 'form-page', contentType: 'image/png' }))
      received.push({ reading, imageId: image?.id ?? null })
      if (reading.page % PAGES_PER_STEP === 1)
        await FormScan.query()
          .where('id', scan.id)
          .update({ pagesRead: reading.page, pageCount: count })
    }
    return received
  })
}

/**
 * Keeps all the pages of a scan, and gives their answers to the sheets. The form is locked: two scans
 * that hold the same sheet come one after the other.
 */
async function keepPages(scanId: string, received: Received[], trx: TransactionClientContract) {
  const { formId } = await FormScan.findOrFail(scanId, { client: trx })
  const form = await lockRow(Form, formId, trx)
  const scan = await lockRow(FormScan, scanId, trx)
  if (scan.state !== 'reading') return
  const sheets = await FormSheet.query({ client: trx }).where('formId', formId).forUpdate()
  const sheetOf = new Map(sheets.map((sheet) => [sheet.number, sheet]))
  const pages = received.map(({ reading, imageId }) => {
    const isRead = reading.status === 'read'
    const number = 'number' in reading ? reading.number : null
    const sheet = number ? sheetOf.get(number) : undefined
    return {
      ...{ id: randomUUID(), scanId, imageId, position: reading.page, status: reading.status },
      reason: reading.status === 'unreadable' ? reading.reason : null,
      sheetId: sheet?.id ?? null,
      boxes: isRead ? reading.boxes : null,
      isSigned: isRead ? reading.isSigned : null,
    }
  })
  await bulkInsert(
    FormPage,
    pages.map((page) => ({ ...page, boxes: page.boxes && (JSON.stringify(page.boxes) as any) })),
    trx
  )
  const files = new FileService()
  for (const { imageId } of pages) if (imageId) await files.keep(imageId, trx)
  const sheetById = new Map(sheets.map((sheet) => [sheet.id, sheet]))
  for (const { id, sheetId, boxes, isSigned } of pages)
    if (sheetId && boxes)
      await takePage(form, sheetById.get(sheetId)!, { id, boxes, isSigned }, trx)
    else if (sheetId) await takePicture(sheetById.get(sheetId)!, id)
  await closeScan(scan, { state: 'read', pagesRead: pages.length, pageCount: pages.length }, trx)
}

/**
 * The file has no use any more: its pages are kept, or it has to be scanned again.
 */
async function closeScan(
  scan: FormScan,
  end: { state: 'read' | 'refused'; problem?: ScanProblem; pagesRead?: number; pageCount?: number },
  trx: TransactionClientContract
) {
  if (scan.fileId) await new FileService().remove(scan.fileId, trx)
  await scan.merge({ ...end, fileId: null }).save()
}

/**
 * Reads a scan that waits. Nothing happens when it was already read: a worker can stop just after.
 */
export async function readFormScan(id: string) {
  const scan = await FormScan.find(id)
  if (scan?.state !== 'reading') return
  try {
    const received = await readPages(scan)
    await db.transaction((trx) => keepPages(id, received, trx))
  } catch (error) {
    if (!(error instanceof ScanRefused)) throw error
    const { problem } = error
    await db.transaction(async (trx) => {
      const locked = await lockRow(FormScan, id, trx)
      if (locked.state === 'reading') await closeScan(locked, { state: 'refused', problem }, trx)
    })
  }
}

/**
 * Says that Gadia could not read this scan. The file stays, to try again.
 */
export async function giveUpScan(id: string) {
  await FormScan.query().where({ id, state: 'reading' }).update({ state: 'failed' })
}
