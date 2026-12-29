import type { SolverCapabilities } from '#contracts/solver'
import type DraftProblem from '#services/solver/draft_problem'

const RECESS_RULE = 'crosses_recess'
const START_RULE = 'forbidden_start'

/**
 * The wishes came after all the rules of each person: a solver knows both, or neither.
 */
export const isOldSolver = ({ preferences }: Pick<SolverCapabilities, 'preferences'>) =>
  preferences.every(({ code }) => code !== 'wishes')

type Built = Pick<ReturnType<DraftProblem['build']>, 'problem' | 'leftOut'>

export const knowsRecess = ({ rules = [] }: Pick<SolverCapabilities, 'rules'>) =>
  rules.includes(RECESS_RULE)

export const knowsStarts = ({ rules = [] }: Pick<SolverCapabilities, 'rules'>) =>
  rules.includes(START_RULE)

/**
 * An older solver refuses the fields that it does not know. What it cannot respect
 * is told before the calculation, and checked in the timetable that comes back.
 */
export function withoutUnknown<Draft extends Built>(
  built: Draft,
  capabilities: Pick<SolverCapabilities, 'rules'>
): Draft {
  const { problem, leftOut } = built
  const slots = problem.days.flatMap((day) => day.slots)
  const losesRecess = !knowsRecess(capabilities) && slots.some(({ recessAfter }) => recessAfter)
  const losesStarts = !knowsStarts(capabilities) && slots.some(({ noStart }) => noStart)
  if (!losesRecess && !losesStarts) return built
  return {
    ...built,
    problem: {
      ...problem,
      days: problem.days.map((day) => ({
        ...day,
        slots: day.slots.map(({ recessAfter, noStart, ...slot }) => ({
          ...slot,
          ...(!losesRecess && recessAfter && { recessAfter }),
          ...(!losesStarts && noStart && { noStart }),
        })),
      })),
      sessions: problem.sessions.map(({ mayCrossRecess, startsAnywhere, ...session }) => ({
        ...session,
        ...(!losesRecess && mayCrossRecess && { mayCrossRecess }),
        ...(!losesStarts && startsAnywhere && { startsAnywhere }),
      })),
    },
    leftOut: [
      ...leftOut,
      ...(losesRecess ? [{ code: 'recess' as const, count: 1 }] : []),
      ...(losesStarts ? [{ code: 'start' as const, count: 1 }] : []),
    ],
  }
}
