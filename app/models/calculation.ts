import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import type { SolverOutcome, SolverStage } from '#contracts/solver'
import { CalculationSchema } from '#database/schema'
import Person from '#models/person'
import Timetable from '#models/timetable'
import type { Fingerprints, LeftOut } from '#services/solver/draft_problem'
import type { Finding } from '#services/solver/findings'
import type { Protected } from '#services/solver/protection'
import type { RuleFamily } from '#services/solver/relaxing'
import type { FoundPlaces } from '#services/solver/found_grid'
import type { NameRow } from '#services/solver/solver_names'

/**
 * - waiting: kept here, not sent yet
 * - running: the solver has it
 * - stopping: somebody asked to stop, with the best timetable
 * - finished: the answer can be read, then accepted
 * - failed: no answer
 * - accepted: a draft was made from it
 */
export type CalculationState =
  | 'waiting'
  | 'running'
  | 'stopping'
  | 'finished'
  | 'failed'
  | 'accepted'

export const OPEN_CALCULATIONS = ['waiting', 'running', 'stopping'] as const

export const isUnderWay = (state: CalculationState) =>
  (OPEN_CALCULATIONS as readonly string[]).includes(state)

/**
 * - UNREACHABLE: no answer for half an hour
 * - KEY_REFUSED, INCOMPATIBLE, REFUSED: the solver does not take it
 * - NO_SOLVER: the settings were removed meanwhile
 * - SOLVER_FAILED: the calculation failed there
 * - INVALID_GRID: Gadia refuses the timetable that came back
 * - INTERRUPTED: stopped before anything was found
 * - TOO_LONG: it should have ended long ago
 * - UNEXPECTED: a failure of Gadia
 */
export type CalculationFailure =
  | 'UNREACHABLE'
  | 'KEY_REFUSED'
  | 'INCOMPATIBLE'
  | 'REFUSED'
  | 'NO_SOLVER'
  | 'SOLVER_FAILED'
  | 'INVALID_GRID'
  | 'INTERRUPTED'
  | 'TOO_LONG'
  | 'UNEXPECTED'

/**
 * A better timetable, found during the calculation
 */
export interface Best {
  foundAt: string
  unplacedCount: number
}

/**
 * The driver would write a list as an array of PostgreSQL
 */
const jsonColumn = () =>
  column({ prepare: (value: unknown) => (value === null ? null : JSON.stringify(value)) })

/**
 * A timetable asked to the solver, from a draft that does not change.
 */
export default class Calculation extends CalculationSchema {
  declare state: CalculationState

  declare stage: SolverStage | null

  declare outcome: SolverOutcome | null

  declare failure: CalculationFailure | null

  /**
   * Goes up each time that Gadia asks for news: a job that is repeated stops.
   */
  declare turn: number

  /**
   * The message as it is sent, compressed. It is erased with the answer.
   */
  declare request: Buffer | null

  /**
   * First failure in a row, while the solver cannot be reached
   */
  declare silentSince: CalculationSchema['silentSince']

  @jsonColumn()
  declare bests: Best[]

  @jsonColumn()
  declare names: NameRow[] | null

  @jsonColumn()
  declare fingerprints: Fingerprints

  @jsonColumn()
  declare leftOut: LeftOut[]

  /**
   * Families of rules set aside for this calculation
   */
  @jsonColumn()
  declare relaxed: RuleFamily[]

  /**
   * People whose week this calculation must not make worse. Empty when it looks for a new
   * timetable.
   */
  @jsonColumn()
  declare protects: Protected[]

  @jsonColumn()
  declare places: FoundPlaces | null

  @jsonColumn()
  declare findings: Finding[] | null

  @belongsTo(() => Person, { foreignKey: 'authorId' })
  declare author: BelongsTo<typeof Person>

  @belongsTo(() => Timetable)
  declare timetable: BelongsTo<typeof Timetable>
}
