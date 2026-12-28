import type { DateTime } from 'luxon'
import type { FamilyState, SchoolState } from '#contracts/absences'
import type { AbsencePeriod } from '#services/absences/periods'

/**
 * What somebody has decided about an absence
 */
export interface Decision {
  reasonId: string | null
  familyState: FamilyState
  schoolState: SchoolState
  comment: string | null

  /**
   * What the family is asked, or why the school refuses, and since when
   */
  familyMessage: string | null
  askedAt: DateTime | null
}

export interface KnownAbsence {
  id: string
  startMinute: number
  endMinute: number
  isOver: boolean

  /**
   * The absence has changed so much since the decision that somebody has to look at it again
   */
  isToReview: boolean

  /**
   * The pupil was there after all: only what was decided is remembered
   */
  isVoided: boolean

  /**
   * Somebody was already told: this must not be forgotten either
   */
  isWarned: boolean
  decision: Decision
}

type Hours = Pick<AbsencePeriod, 'startMinute' | 'endMinute'>

const NOT_DECIDED: Decision = {
  reasonId: null,
  familyState: 'none',
  schoolState: 'open',
  comment: null,
  familyMessage: null,
  askedAt: null,
}

const isSameDecision = (one: Decision, other: Decision) =>
  one.reasonId === other.reasonId &&
  one.familyState === other.familyState &&
  one.schoolState === other.schoolState &&
  one.comment === other.comment &&
  one.familyMessage === other.familyMessage

const isHandled = ({ decision }: KnownAbsence) => !isSameDecision(decision, NOT_DECIDED)

const isKept = (row: KnownAbsence) => isHandled(row) || row.isWarned

const overlaps = (one: Hours) => (other: Hours) =>
  one.startMinute < other.endMinute && other.startMinute < one.endMinute

const isSame = (one: KnownAbsence, other: KnownAbsence) =>
  one.startMinute === other.startMinute &&
  one.endMinute === other.endMinute &&
  one.isOver === other.isOver &&
  one.isToReview === other.isToReview &&
  one.isVoided === other.isVoided

/**
 * Brings the absences of one pupil on one day up to date with the roll calls, which can come in
 * any order. An absence keeps its identifier and what was decided as long as a part of it stays.
 * Once somebody has handled it or warned the family, it is voided and never removed.
 */
export function reconcile(known: KnownAbsence[], periods: AbsencePeriod[]) {
  const live = known.filter(({ isVoided }) => !isVoided)
  const taken = new Map<string, KnownAbsence>()
  const created: Omit<KnownAbsence, 'id'>[] = []

  for (const [index, period] of periods.entries()) {
    const { startMinute, endMinute, isOver } = period
    const touched = live.filter(overlaps(period))
    const free = touched.filter(({ id }) => !taken.has(id))
    const former = known.filter(
      (row) => row.isVoided && !taken.has(row.id) && overlaps(period)(row)
    )
    const keeper =
      free.find(isHandled) ?? free[0] ?? (touched.length === 0 ? former.at(-1) : undefined)
    const source = keeper ?? touched.find(isHandled)

    const isShared =
      !!source &&
      isHandled(source) &&
      periods.some((other, place) => place !== index && overlaps(other)(source))
    const isDoubtful = touched.some(
      (row) => isHandled(row) && !isSameDecision(row.decision, source!.decision)
    )
    const next = {
      startMinute,
      endMinute,
      isOver,
      isVoided: false,
      isWarned: false,
      isToReview: !!source?.isToReview || !!source?.isVoided || isShared || isDoubtful,
      decision: source?.decision ?? NOT_DECIDED,
    }
    if (keeper) taken.set(keeper.id, { ...next, id: keeper.id, isWarned: keeper.isWarned })
    else created.push(next)
  }

  const left = live.filter(({ id }) => !taken.has(id))
  for (const row of left.filter(isKept)) taken.set(row.id, { ...row, isVoided: true })
  return {
    created,
    updated: known.flatMap((row) => {
      const next = taken.get(row.id)
      return next && !isSame(row, next) ? [next] : []
    }),
    removed: left.filter((row) => !isKept(row)).map(({ id }) => id),
  }
}
