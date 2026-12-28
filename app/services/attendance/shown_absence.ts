import type Absence from '#models/absence'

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
export const describeHandling = (row: Absence) => ({
  version: row.version,
  reasonId: row.reasonId,
  familyState: row.familyState,
  schoolState: row.schoolState,
  comment: row.comment,
  isToReview: row.isToReview,
  handledAt: row.handledAt?.toUTC().toISO() ?? null,
})
