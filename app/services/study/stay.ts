import type { GateAnswer, LeaveRule } from '#contracts/leave'

export interface Hours {
  startMinute: number
  endMinute: number
}

/**
 * The lessons of a pupil on one day
 */
export interface PupilDay {
  /**
   * Those of the usual timetable, even cancelled or moved away
   */
  usual: Hours[]

  /**
   * Those that really take place
   */
  actual: Hours[]
}

/**
 * Between two lessons, less than this is a break: nobody goes out
 */
export const SHORT_BREAK = 30

const byStart = (one: Hours, other: Hours) => one.startMinute - other.startMinute

const overlaps = (one: Hours) => (other: Hours) =>
  one.startMinute < other.endMinute && other.startMinute < one.endMinute

const isDuring =
  (minute: number) =>
  ({ startMinute, endMinute }: Hours) =>
    startMinute <= minute && minute < endMinute

/**
 * Joins the hours that are less than "gap" minutes apart
 */
function join(hours: Hours[], gap: number): Hours[] {
  const joined: Hours[] = []
  for (const { startMinute, endMinute } of hours.toSorted(byStart)) {
    const last = joined.at(-1)
    if (last && startMinute - last.endMinute < gap)
      last.endMinute = Math.max(last.endMinute, endMinute)
    else joined.push({ startMinute, endMinute })
  }
  return joined
}

/**
 * Lists the hours when a pupil has to stay at school. Without a permission that somebody has
 * written down, they stay from their first lesson to their last one: of the half-day for who
 * eats at home, of the day for the others.
 */
export function hoursToStay(
  { regime, permission }: LeaveRule,
  { usual, actual }: PupilDay,
  halfDayCut: number
): Hours[] {
  if (permission === 'actual') return join(actual, SHORT_BREAK)
  const every = [...usual, ...actual]
  if (permission === 'usual') return join(every, SHORT_BREAK)
  if (regime !== 'external') return join(every, Infinity)
  const isMorning = ({ startMinute }: Hours) => startMinute < halfDayCut
  return [
    ...join(every.filter(isMorning), Infinity),
    ...join(
      every.filter((one) => !isMorning(one)),
      Infinity
    ),
  ]
}

/**
 * Tells whether a pupil can go out at this minute. Outside of the lessons of the day, a boarder
 * does not simply go home: somebody has to look, and so for who could be one.
 */
export function answerAtGate(
  rule: LeaveRule,
  day: PupilDay,
  minute: number,
  halfDayCut: number
): GateAnswer {
  if (hoursToStay(rule, day, halfDayCut).some(isDuring(minute))) return 'stay'
  const [whole] = join([...day.usual, ...day.actual], Infinity)
  const canBeBoarder = rule.regime === null || rule.regime === 'boarder'
  return canBeBoarder && !(whole && isDuring(minute)(whole)) ? 'ask' : 'leave'
}

/**
 * Tells whether a pupil without a lesson has to be in a study period. Over lunch, only the one
 * whose lesson is cancelled: the others are eating.
 */
export function isExpectedInStudy(
  rule: LeaveRule,
  day: PupilDay,
  period: Hours,
  { halfDayCut, lunch }: { halfDayCut: number; lunch: Hours | null }
): boolean {
  if (day.actual.some(overlaps(period))) return false
  if (!hoursToStay(rule, day, halfDayCut).some(overlaps(period))) return false
  const isLunch =
    lunch !== null && lunch.startMinute <= period.startMinute && period.endMinute <= lunch.endMinute
  return !isLunch || day.usual.some(overlaps(period))
}
