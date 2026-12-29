import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { SolverCapabilities } from '#contracts/solver'
import TimetablePreference from '#models/timetable_preference'

/**
 * Each preference with its name in the messages of the solver:
 *
 * - pupilGaps, teacherGaps: hours without a lesson between two others
 * - courseSpread: the lessons of a course on different days
 * - dailyBalance: days of the same length for the pupils
 * - teacherWishes: hours that a teacher prefers to keep free
 * - teacherDays: fewer days at school for a teacher
 * - roomStability: the same room for a course
 * - roomChanges: the same room for a teacher and pupils who stay together
 * - wishes: the constraints that are only wished
 * - previousChanges: stay close to the draft
 */
const SOLVER_CODES = {
  pupilGaps: 'profile_gaps',
  teacherGaps: 'teacher_gaps',
  courseSpread: 'course_spread',
  dailyBalance: 'daily_balance',
  teacherWishes: 'teacher_wishes',
  teacherDays: 'teacher_days',
  roomStability: 'room_stability',
  roomChanges: 'room_changes',
  wishes: 'wishes',
  previousChanges: 'previous_changes',
} as const

export type Preference = keyof typeof SOLVER_CODES

export const PREFERENCES = Object.keys(SOLVER_CODES) as Preference[]

/**
 * From 0, without importance, to 4, very important
 */
export type PreferenceLevels = Record<Preference, number>

const USUAL = 2

/**
 * How many times the weight that the solver advises
 */
const FACTORS = [0, 0.5, 1, 2, 4]

export async function readPreferences(): Promise<PreferenceLevels> {
  const saved = await TimetablePreference.query().first()
  const levels = PREFERENCES.map((code) => [
    code,
    saved?.levels[code] ?? (code === 'previousChanges' ? 0 : USUAL),
  ])
  return Object.fromEntries(levels) as PreferenceLevels
}

/**
 * Two people can start a calculation at the same time: the last one wins.
 */
export async function savePreferences(levels: PreferenceLevels, trx: TransactionClientContract) {
  const saved = await TimetablePreference.query({ client: trx }).forUpdate().first()
  if (saved) await saved.merge({ levels }).save()
  else await TimetablePreference.create({ levels }, { client: trx })
}

export const listIgnored = (advised: SolverCapabilities['preferences']) =>
  PREFERENCES.filter((one) => advised.every(({ code }) => code !== SOLVER_CODES[one]))

/**
 * The solver counts these in slots
 */
const COUNTED_IN_SLOTS: Preference[] = ['pupilGaps', 'teacherGaps', 'dailyBalance', 'teacherWishes']

/**
 * A preference that the solver does not know is not sent. An hour cut in steps counts for several
 * slots: the other preferences then weigh as many times more, so that nothing changes.
 */
export function weigh(
  levels: PreferenceLevels,
  advised: SolverCapabilities['preferences'],
  stepsPerHour = 1
) {
  const weights = advised.flatMap(({ code, weight }) => {
    const known = PREFERENCES.find((one) => SOLVER_CODES[one] === code)
    if (!known) return []
    const level = levels[known]
    const factor = COUNTED_IN_SLOTS.includes(known) ? 1 : stepsPerHour
    return [[code, level === 0 ? 0 : Math.max(1, Math.round(weight * FACTORS[level])) * factor]]
  })
  return Object.fromEntries(weights) as Record<string, number>
}
