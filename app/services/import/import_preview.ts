import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ANY_ENTRY } from '#contracts/sign_in'
import { ImportClosed } from '#exceptions/import_exceptions'
import Import, { type ImportFailure, type ItemCount } from '#models/import'
import ImportFile from '#models/import_file'
import ImportItem from '#models/import_item'
import { bulkInsert } from '#services/bulk_insert'
import { today } from '#services/calendar'
import { csvKindOf } from '#services/import/columns'
import { readCsv } from '#services/import/csv_reader'
import { erasePreview } from '#services/import/import_purge_service'
import type { OfficialKind } from '#services/import/official/closed_list'
import { type OfficialTree, toSheets } from '#services/import/official/official_rows'
import type { ImportPlan, ItemValues, PlanItem, Sheets } from '#services/import/plan_types'
import { planImport } from '#services/import/planner'
import { readSchoolState } from '#services/import/school_state'
import { hideStaffNumber } from '#services/import/values'
import RightsService from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { keyedHash } from '#services/secret'

function readSheet({ id: fileId, content, columns }: ImportFile) {
  const { rows } = readCsv(content)
  return rows.map(({ line, values, isBroken }) => {
    const named = columns.flatMap((field, index) =>
      field ? [[field, values[index] ?? ''] as const] : []
    )
    return { fileId, line, values: Object.fromEntries(named), ...(isBroken && { isBroken }) }
  })
}

function readSheets(files: ImportFile[]) {
  const sheets: Sheets = {}
  for (const file of files) {
    const kind = csvKindOf(file)
    sheets[kind] = [...(sheets[kind] ?? []), ...readSheet(file)]
  }
  return sheets
}

const readTree = ({ id, kind, content }: ImportFile): OfficialTree => ({
  id,
  kind: kind as OfficialKind,
  root: JSON.parse(content.toString()),
})

function countItems(items: PlanItem[]): ItemCount[] {
  const counts = new Map<string, ItemCount>()
  for (const { subject, action } of items) {
    const key = `${action} ${subject}`
    const line = counts.get(key) ?? { subject, action, count: 0 }
    line.count++
    counts.set(key, line)
  }
  return [...counts.values()]
}

/**
 * The same files, answers and school always give the same text. It needs the key
 * of the instance: the plan holds staff numbers, which could be guessed.
 */
export const fingerprintOf = (plan: ImportPlan) => keyedHash('import-plan', JSON.stringify(plan))

/**
 * The preview tells that a number is there, without giving it.
 */
function hideStaffNumbers({ person, changes, ...values }: ItemValues): ItemValues {
  return {
    ...values,
    ...(person && {
      person: { ...person, staffNumber: person.staffNumber && hideStaffNumber(person.staffNumber) },
    }),
    ...(changes && {
      changes: changes.map((change) =>
        change.field === 'staffNumber'
          ? { ...change, to: hideStaffNumber(String(change.to)) }
          : change
      ),
    }),
  }
}

const isOpenDoubt = ({ action, values }: PlanItem) => action === 'doubt' && !values.choice

/**
 * Compares the files of an import with the school, and keeps the result until
 * the import ends. The people and classes are only read.
 */
export default class ImportPreview {
  constructor(private client: TransactionClientContract) {}

  async compute({ id, schoolYearId, source }: Import, readerId: string) {
    const { client } = this
    const year = await lockOpenYear(schoolYearId, client)
    const rights = await new RightsService().load(readerId, today(), ANY_ENTRY, client)
    if (!rights.can('import.run')) throw new ImportClosed()

    const files = await ImportFile.query({ client })
      .where('importId', id)
      .orderBy('createdAt')
      .orderBy('id')
    const sheets = source === 'official' ? toSheets(files.map(readTree)) : readSheets(files)
    const answers = await client
      .from('import_decisions')
      .where('import_id', id)
      .select('key', 'choice')
    const decisions = new Map<string, string>(answers.map(({ key, choice }) => [key, choice]))
    const state = await readSchoolState(year, rights, source, client)
    const plan = planImport(sheets, state, decisions)
    return { plan, year, rights }
  }

  /**
   * Does nothing when the import was given up in the meantime.
   */
  async refresh(id: string) {
    const { client } = this
    const found = await Import.query({ client })
      .where({ id, state: 'checking' })
      .forUpdate()
      .first()
    if (!found?.checkerId) return
    const { plan } = await this.compute(found, found.checkerId)
    await this.store(found, plan)
  }

  /**
   * Replaces the preview that people read.
   */
  async store(found: Import, plan: ImportPlan, failure: ImportFailure | null = null) {
    const { client } = this
    const { id } = found
    const { items } = plan
    await erasePreview([id], client)
    await bulkInsert(
      ImportItem,
      items.map(({ values, ...item }, position) => ({
        ...item,
        id: randomUUID(),
        importId: id,
        position,
        values: JSON.stringify(hideStaffNumbers(values)) as unknown as ItemValues,
      })),
      client
    )
    await found
      .merge({
        state: 'ready',
        failure,
        counts: countItems(items),
        openDoubts: items.filter(isOpenDoubt).length,
        fingerprint: fingerprintOf(plan),
      })
      .save()
  }

  /**
   * Gives the files back to the school, which can try again.
   */
  async giveUp(id: string) {
    const { client } = this
    const found = await Import.query({ client })
      .where({ id, state: 'checking' })
      .forUpdate()
      .first()
    await found?.merge({ state: 'draft', failure: 'CHECK_FAILED' }).save()
  }
}
