import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  ColumnUnknown,
  FilesNotReady,
  ImportBusy,
  ImportClosed,
  OtherSource,
  TooManyFiles,
} from '#exceptions/import_exceptions'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import CheckImportJob from '#jobs/check_import_job'
import Import, { type ImportSource, isBusy, isOpen } from '#models/import'
import ImportFile from '#models/import_file'
import {
  type Columns,
  csvKindOf,
  describeFields,
  findMistake,
  headerKey,
  type ImportKind,
  isKnownHeader,
  type KnownColumns,
  plainHeader,
  suggest,
} from '#services/import/columns'
import { type CsvRow, readCsv } from '#services/import/csv_reader'
import { closeOldImports, eraseContent, erasePreview } from '#services/import/import_purge_service'
import { hasStaffNumber, hideStaffNumber } from '#services/import/values'
import { inTransaction } from '#services/queue_service'
import { lockOpenYear } from '#services/school_calendar'
import { lockRow } from '#services/structure_change'

const LIFETIME = { days: 7 }
const MAX_FILES = 10
const EXAMPLES = 3
const LONGEST_EXAMPLE = 100

const NO_PREVIEW = { failure: null, counts: null, fingerprint: null, openDoubts: 0 }

/**
 * Colleagues read the examples too. A staff number is hidden wherever it is, as
 * its column can be wrong.
 */
function readExamples(rows: CsvRow[], column: number, isStaffNumber: boolean) {
  const hide = (text: string) =>
    text && (isStaffNumber || hasStaffNumber(text)) ? hideStaffNumber(text) : text
  return rows
    .slice(0, EXAMPLES)
    .map(({ values }) => hide(values[column] ?? '').slice(0, LONGEST_EXAMPLE))
}

/**
 * Leaves what is already hidden, or empty
 */
const hideChosen = (text: string) =>
  text === '' || text.startsWith('•') ? text : hideStaffNumber(text)

/**
 * What the screen shows of a file, without its content. A colleague does not see
 * the examples, nor a header that could be the first line of a file without headers:
 * they could be about their own family.
 */
export function describeFile(file: ImportFile, readerId: string) {
  const { id, name, rowCount, headers, examples, columns } = file
  const kind = csvKindOf(file)
  const isOwn = file.uploaderId === readerId
  return {
    id,
    name,
    kind,
    rowCount,
    columns: headers.map((header, index) => ({
      header: isOwn || isKnownHeader(header) ? header : '',
      examples: isOwn ? examples[index] : [],
      field: columns[index],
    })),
    fields: describeFields(kind),
    mistake: findMistake(kind, columns),
  }
}

/**
 * Prepares an import: nothing is written in the school yet.
 */
export default class ImportDrafts {
  constructor(private client: TransactionClientContract) {}

  async open(yearId: string, authorId: string, source: ImportSource = 'csv'): Promise<Import> {
    const now = DateTime.now()
    await closeOldImports(now, this.client)
    const year = await lockOpenYear(yearId, this.client)
    const expiresAt = now.plus(LIFETIME)
    const values = { schoolYearId: year.id, authorId, source, state: 'draft', expiresAt }
    return Import.create(values as Partial<Import>, { client: this.client })
  }

  async cancel(id: string) {
    const found = await this.lockOpen(id)
    if (found.state === 'applying') throw new ImportBusy()
    await eraseContent([id], this.client)
    await found.merge({ state: 'cancelled' }).save()
  }

  async addFile(
    importId: string,
    uploaderId: string,
    name: string,
    content: Buffer
  ): Promise<ImportFile> {
    const draft = await this.lock(importId)
    if (draft.source !== 'csv') throw new OtherSource()
    const files = await this.client.from('import_files').where('import_id', importId).select('id')
    if (files.length >= MAX_FILES) throw new TooManyFiles()

    const { headers, rows } = readCsv(content)
    const proposal = suggest(headers, undefined, await this.knownColumns())
    const examples = headers.map((header, column) => {
      const isNamed = plainHeader(header).includes('numen')
      return readExamples(rows, column, isNamed || proposal.columns[column] === 'staffNumber')
    })
    await this.forgetAnswers(importId)
    const shown = headers.map((header) =>
      hasStaffNumber(header) ? hideStaffNumber(header) : header
    )
    return ImportFile.create(
      {
        importId,
        uploaderId,
        name,
        content,
        headers: shown,
        examples,
        rowCount: rows.length,
        ...proposal,
      },
      { client: this.client }
    )
  }

  async removeFile(importId: string, fileId: string) {
    const file = await this.lockFile(importId, fileId)
    await file.delete()
    await this.forgetAnswers(importId)
  }

  /**
   * Keeps an incomplete choice too: the answer tells what is missing. Only a
   * complete one is proposed again for the next file.
   */
  async chooseColumns(importId: string, fileId: string, kind: ImportKind, columns: Columns) {
    const file = await this.lockFile(importId, fileId)
    csvKindOf(file)
    const mistake = findMistake(kind, columns)
    if (columns.length !== file.headers.length || mistake?.code === 'E_COLUMN_UNKNOWN') {
      throw new ColumnUnknown()
    }
    const examples = file.examples.map((texts, column) =>
      columns[column] === 'staffNumber' ? texts.map(hideChosen) : texts
    )
    await file.merge({ kind, columns, examples }).save()
    await this.forgetAnswers(importId)
    if (!mistake) await this.remember(kind, file)
    return file
  }

  /**
   * An answer was given for what the files said: with another file, the same key
   * can ask for something else.
   */
  async forgetAnswers(importId: string) {
    await this.client.from('import_decisions').where('import_id', importId).delete()
  }

  private async remember(kind: ImportKind, { headers, columns }: ImportFile) {
    const choices = new Map(
      headers.flatMap((header, index) =>
        plainHeader(header) ? [[headerKey(kind, header), columns[index]] as const] : []
      )
    )
    const rows = [...choices].map(([key, field]) => ({ header_key: key, field }))
    if (rows.length === 0) return
    await this.client
      .insertQuery()
      .table('import_columns')
      .knexQuery.insert(rows)
      .onConflict('header_key')
      .merge()
  }

  private async knownColumns(): Promise<KnownColumns> {
    const rows = await this.client.from('import_columns').select('header_key', 'field')
    return new Map(rows.map(({ header_key: key, field }) => [key, field]))
  }

  /**
   * Two changes of the same import wait for each other.
   */
  private async lockOpen(id: string): Promise<Import> {
    const found = await lockRow(Import, id, this.client)
    if (!isOpen(found.state) || found.expiresAt <= DateTime.now()) throw new ImportClosed()
    return found
  }

  /**
   * Any change of the files makes the preview wrong.
   */
  async lock(id: string): Promise<Import> {
    const found = await this.lockOpen(id)
    if (isBusy(found.state)) throw new ImportBusy()
    await erasePreview([id], this.client)
    return found.merge({ ...NO_PREVIEW, state: 'draft' }).save()
  }

  /**
   * Compares the files with the school in the background, with the rights of
   * whoever asks for it.
   */
  async check(id: string, checkerId: string) {
    const draft = await this.lock(id)
    const files = await ImportFile.query({ client: this.client })
      .where('importId', id)
      .select('id', 'kind', 'columns')
    const isReady =
      draft.source === 'official' ||
      files.every((file) => !findMistake(csvKindOf(file), file.columns))
    if (files.length === 0 || !isReady) throw new FilesNotReady()
    await lockOpenYear(draft.schoolYearId, this.client)
    await draft.merge({ state: 'checking', checkerId }).save()
    await CheckImportJob.dispatch({ importId: id }).with(inTransaction(this.client))
  }

  private async lockFile(importId: string, id: string): Promise<ImportFile> {
    await this.lock(importId)
    const file = await ImportFile.query({ client: this.client }).where({ id, importId }).first()
    if (!file) throw new StructureNotFound()
    return file
  }
}
