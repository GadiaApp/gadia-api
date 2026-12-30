import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import AbsenceStatement from '#models/absence_statement'
import type { Period } from '#services/absences/statements'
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
  isFromSchool: row.isFromSchool,
  author: describeName(row.author),
})

const after = (day: string, minute: number, otherDay: string, otherMinute: number) =>
  day > otherDay || (day === otherDay && minute > otherMinute)

/**
 * Joins the periods that touch each other: two parents can announce the same day, and nobody has
 * to know it.
 */
export function joinPeriods(periods: Period[]): Period[] {
  const joined: Period[] = []
  for (const { startsOn, startMinute, endsOn, endMinute } of periods.toSorted(
    (one, other) =>
      one.startsOn.localeCompare(other.startsOn) || one.startMinute - other.startMinute
  )) {
    const last = joined.at(-1)
    if (!last || after(startsOn, startMinute, last.endsOn, last.endMinute))
      joined.push({ startsOn, startMinute, endsOn, endMinute })
    else if (after(endsOn, endMinute, last.endsOn, last.endMinute))
      Object.assign(last, { endsOn, endMinute })
  }
  return joined
}

/**
 * Keeps the hours of one day, without telling how long the rest lasts
 */
export const hoursOn = (day: string, periods: Period[]) =>
  joinPeriods(periods).map(({ startsOn, startMinute, endsOn, endMinute }) => ({
    startMinute: startsOn < day ? 0 : startMinute,
    endMinute: endsOn > day ? 1440 : endMinute,
  }))
