import type { SolverCapabilities, SolverProtection } from '#contracts/solver'

/**
 * Each side that a school can protect, with its name in the messages of the solver
 */
const SIDES = { pupils: 'students', teachers: 'teachers' } as const satisfies Record<
  string,
  SolverProtection
>

export type Protected = keyof typeof SIDES

export const PROTECTED = Object.keys(SIDES) as Protected[]

/**
 * False for a solver that is too old to improve a timetable
 */
export const canProtect = ({ protections = [] }: Pick<SolverCapabilities, 'protections'>) =>
  PROTECTED.every((side) => protections.includes(SIDES[side]))

export const nameProtected = (protects: Protected[]) => protects.map((side) => SIDES[side])
