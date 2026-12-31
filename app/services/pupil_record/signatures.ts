import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { EntryNotFound, MeasureNotFound } from '#exceptions/record_exceptions'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import Measure from '#models/measure'
import NotebookEntry from '#models/notebook_entry'
import { lockPupils } from '#services/absences/refresh'
import { isShown } from '#services/pupil_record/publication'
import type { Rights } from '#services/rights_service'

export type Signed = { kind: 'measure' | 'entry'; id: string; version: number }

async function find(
  kind: Signed['kind'],
  id: string,
  trx: TransactionClientContract,
  isLocked = false
) {
  const Model = kind === 'measure' ? Measure : NotebookEntry
  const query = (Model as typeof Measure).query({ client: trx }).where({ id })
  const row: Measure | NotebookEntry | null = await (isLocked ? query.forUpdate() : query).first()
  return row
}

/**
 * Tells that a guardian has read something, as it was when they read it. Twice says nothing more.
 */
export async function sign(
  { kind, id, version }: Signed,
  rights: Rights,
  trx: TransactionClientContract
) {
  const NotFound = kind === 'measure' ? MeasureNotFound : EntryNotFound
  const known = await find(kind, id, trx)
  if (!known) throw new NotFound()
  await lockPupils([known.pupilId, rights.personId], trx)
  const row = await find(kind, id, trx, true)
  const grant = await rights.explain('record.sign', known.pupilId, trx)
  if (!row || !grant || !isShown(row)) throw new NotFound()
  if (row.version !== version) throw new ChangedMeanwhile()
  const now = DateTime.now().toJSDate()
  await trx.rawQuery(
    `insert into record_signatures (id, ${kind}_id, guardian_id, created_at, updated_at)
      values (?, ?, ?, ?, ?) on conflict do nothing`,
    [randomUUID(), id, rights.personId, now, now]
  )
  return { id: row.pupilId, grant }
}
