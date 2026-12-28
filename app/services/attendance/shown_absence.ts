import type { DateTime } from 'luxon'
import type Absence from '#models/absence'
import { familyStateOf, type Said } from '#services/absences/statements'

/**
 * What anybody who sees an absence knows: never why
 */
export const describeAbsence = (row: Absence) => ({
  id: row.id,
  date: row.heldOn,
  startMinute: row.startMinute,
  endMinute: row.endMinute,
  isOver: row.isOver,
  isJustified: row.schoolState === 'accepted',
})

/**
 * What was decided, only for those who can decide
 */
export const describeHandling = (row: Absence, statements: Said[], warnedAt?: DateTime) => ({
  version: row.version,
  reasonId: row.reasonId,
  familyState: familyStateOf(row, statements),
  familyMessage: row.familyMessage,
  schoolState: row.schoolState,
  comment: row.comment,
  isToReview: row.isToReview,
  warnedAt: warnedAt?.toUTC().toISO() ?? null,
  handledAt: row.handledAt?.toUTC().toISO() ?? null,
})
