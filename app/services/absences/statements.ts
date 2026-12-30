import type { DateTime } from 'luxon'
import type { FamilyState, SchoolState } from '#contracts/absences'

export interface Period {
  startsOn: string
  startMinute: number
  endsOn: string
  endMinute: number
}

export interface Said extends Period {
  /**
   * Last time that the family has added something, a document included
   */
  answeredAt: DateTime
  reasonId?: string | null
  text?: string | null
}

/**
 * The school can note until when a pupil is away without knowing why: the family has then
 * explained nothing.
 */
const explains = ({ reasonId, text }: Said) => reasonId !== null || text !== null

export interface Justifiable {
  heldOn: string
  startMinute: number
  endMinute: number
  familyState: FamilyState
  askedAt: DateTime | null
}

type Hours = Pick<Justifiable, 'heldOn' | 'startMinute' | 'endMinute'>

/**
 * The school has answered. Asking the family for something opens the absence again.
 */
export const isDecided = ({ schoolState }: { schoolState: SchoolState }) => schoolState !== 'open'

const isBefore = (day: string, minute: number, otherDay: string, otherMinute: number) =>
  day < otherDay || (day === otherDay && minute < otherMinute)

/**
 * The whole absence is explained, and not only a part of it
 */
export const covers = (
  { startsOn, startMinute, endsOn, endMinute }: Period,
  absence: Hours
): boolean =>
  !isBefore(absence.heldOn, absence.startMinute, startsOn, startMinute) &&
  !isBefore(endsOn, endMinute, absence.heldOn, absence.endMinute)

/**
 * Nothing of the period is left out of the absence
 */
export const isWithin = (period: Period, absence: Hours): boolean =>
  period.startsOn === absence.heldOn &&
  period.endsOn === absence.heldOn &&
  period.startMinute >= absence.startMinute &&
  period.endMinute <= absence.endMinute

export const touches = (
  { startsOn, startMinute, endsOn, endMinute }: Period,
  absence: Hours
): boolean =>
  isBefore(absence.heldOn, absence.startMinute, endsOn, endMinute) &&
  isBefore(startsOn, startMinute, absence.heldOn, absence.endMinute)

/**
 * What the family has said, as far as the hours of the absence are known today. It is computed at
 * each reading: a roll call that comes later changes the hours, and nothing has to be written
 * again. What the school asks for is only answered by what comes after its question.
 */
export function familyStateOf(absence: Justifiable, said: Said[]): FamilyState {
  if (absence.familyState === 'justified') return 'justified'
  const isAnswered = said.some(
    (one) =>
      explains(one) &&
      covers(one, absence) &&
      (absence.familyState === 'none' || !absence.askedAt || one.answeredAt > absence.askedAt)
  )
  return isAnswered ? 'justified' : absence.familyState
}
