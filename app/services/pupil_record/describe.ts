import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { schoolTime } from '#services/calendar'
import type Measure from '#models/measure'
import type NotebookEntry from '#models/notebook_entry'
import type RecordSignature from '#models/record_signature'
import { namePupils } from '#services/attendance/pupils'
import { describeName } from '#services/names'
import { isShown } from '#services/pupil_record/publication'

type Names = Awaited<ReturnType<typeof namePupils>>

/**
 * Leaves out what should have been erased, even when the nightly task has not run
 */
export const keepUntilErased = <Query extends { where(callback: (query: any) => void): Query }>(
  query: Query,
  day = schoolTime().day
) => query.where((kept) => kept.whereNull('erased_on').orWhere('erased_on', '>=', day))

export const withMeasureDetails = (query: ModelQueryBuilderContract<typeof Measure, Measure>) =>
  query
    .preload('author')
    .preload('pronouncer')
    .preload('supervisor')
    .preload('room')
    .preload('signatures', (one) => one.preload('guardian').orderBy('createdAt'))

export const withEntryDetails = (
  query: ModelQueryBuilderContract<typeof NotebookEntry, NotebookEntry>
) =>
  query
    .preload('author')
    .preload('signatures', (one) => one.preload('guardian').orderBy('createdAt'))

const describeSignatures = (rows: RecordSignature[]) =>
  rows.map(({ guardian, createdAt }) => ({
    guardian: describeName(guardian),
    signedAt: createdAt.toUTC().toISO()!,
  }))

/**
 * What everybody who can read a measure reads
 */
export const describeDecision = (row: Measure) => ({
  ...{ id: row.id, version: row.version, type: row.type, state: row.state },
  ...{ reason: row.reason, task: row.task, hours: row.hours },
  ...{ startsOn: row.startsOn, endsOn: row.endsOn },
  ...{ startMinute: row.startMinute, endMinute: row.endMinute },
  room: row.room ? { id: row.room.id, name: row.room.name } : null,
  ...{ givenOn: row.givenOn, decidedBy: row.decidedBy },
  ...{ suspendedUntil: row.suspendedUntil, liftedOn: row.liftedOn },
  author: describeName(row.pronouncer ?? row.author),
})

/**
 * A measure as the school reads it. "shownFrom" is null while somebody holds it back.
 */
export const describeMeasure = (row: Measure, names: Names) => ({
  ...describeDecision(row),
  pupil: names.get(row.pupilId)!,
  writtenBy: describeName(row.author),
  supervisor: row.supervisor ? describeName(row.supervisor) : null,
  ...{ heardOn: row.heardOn, erasedOn: row.erasedOn, incidentId: row.incidentId },
  shownFrom: row.shownFrom?.toUTC().toISO() ?? null,
  isShown: isShown(row),
  signatures: describeSignatures(row.signatures),
})

export const describeWord = (row: NotebookEntry) => ({
  ...{ id: row.id, version: row.version, kind: row.kind, text: row.text },
  ...{ needsSignature: row.needsSignature, writtenOn: row.writtenOn },
  author: describeName(row.author),
})

export const describeEntry = (row: NotebookEntry, names: Names) => ({
  ...describeWord(row),
  pupil: names.get(row.pupilId)!,
  shownFrom: row.shownFrom?.toUTC().toISO() ?? null,
  isShown: isShown(row),
  signatures: describeSignatures(row.signatures),
})

/**
 * Describes measures and words with the names of their pupils
 */
export async function describeAll(
  measures: Measure[],
  entries: NotebookEntry[],
  client: QueryClientContract
) {
  const pupilIds = [...measures, ...entries].map(({ pupilId }) => pupilId)
  const names = await namePupils(pupilIds, schoolTime().day, client)
  return {
    measures: measures.map((row) => describeMeasure(row, names)),
    entries: entries.map((row) => describeEntry(row, names)),
  }
}
