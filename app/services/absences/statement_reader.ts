import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import AbsenceStatement from '#models/absence_statement'
import { describeName } from '#services/names'

/**
 * Finds what was said about some days, the first one first. Without a last day, everything to
 * come is in it; without pupils, the whole school is.
 */
export function findStatements(
  pupilIds: string[] | null,
  { from, to }: { from: string; to: string | null },
  client: QueryClientContract
) {
  const query = AbsenceStatement.query({ client })
    .where('endsOn', '>=', from)
    .orderBy('startsOn')
    .orderBy('startMinute')
    .orderBy('createdAt')
  if (pupilIds) query.whereIn('pupilId', pupilIds)
  if (to) query.where('startsOn', '<=', to)
  return query
}

export const describePeriod = ({ startsOn, startMinute, endsOn, endMinute }: AbsenceStatement) => ({
  startsOn,
  startMinute,
  endsOn,
  endMinute,
})

/**
 * Everything of a message, only for its author and those who handle the absences. Its reason has
 * to be loaded.
 */
export const describeStatement = (row: AbsenceStatement) => ({
  id: row.id,
  ...describePeriod(row),
  reasonId: row.reasonId,
  reason: row.reasonId ? row.reason.name : null,
  text: row.text,
  hasFile: row.fileId !== null,
  sentAt: row.createdAt.toUTC().toISO()!,
})

/**
 * Same thing with who wrote it, for the school only. The author has to be loaded too.
 */
export const describeForSchool = (row: AbsenceStatement) => ({
  ...describeStatement(row),
  author: describeName(row.author),
})

/**
 * Keeps each period once: two parents can announce the same day, and nobody has to know it
 */
export function distinctPeriods(rows: AbsenceStatement[]) {
  const periods = new Map(rows.map((row) => [JSON.stringify(describePeriod(row)), row]))
  return [...periods.values()].map(describePeriod)
}
