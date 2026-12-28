import type { SolverCapabilities } from '#contracts/solver'
import type DraftProblem from '#services/solver/draft_problem'

const RECESS_RULE = 'crosses_recess'

/**
 * The wishes came after all the rules of each person: a solver knows both, or neither.
 */
export const isOldSolver = ({ preferences }: Pick<SolverCapabilities, 'preferences'>) =>
  preferences.every(({ code }) => code !== 'wishes')

type Built = Pick<ReturnType<DraftProblem['build']>, 'problem' | 'leftOut'>

export const knowsRecess = ({ rules = [] }: Pick<SolverCapabilities, 'rules'>) =>
  rules.includes(RECESS_RULE)

/**
 * An older solver refuses the fields that it does not know. What it cannot respect
 * is told before the calculation, and checked in the timetable that comes back.
 */
export function withoutUnknown<Draft extends Built>(
  built: Draft,
  capabilities: Pick<SolverCapabilities, 'rules'>
): Draft {
  const { problem, leftOut } = built
  const recesses = problem.days.flatMap(({ slots }) => slots.filter((slot) => slot.recessAfter))
  if (recesses.length === 0 || knowsRecess(capabilities)) return built
  return {
    ...built,
    problem: {
      ...problem,
      days: problem.days.map((day) => ({
        ...day,
        slots: day.slots.map(({ recessAfter, ...slot }) => slot),
      })),
      sessions: problem.sessions.map(({ mayCrossRecess, ...session }) => session),
    },
    leftOut: [...leftOut, { code: 'recess', count: 1 }],
  }
}
