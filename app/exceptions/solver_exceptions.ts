import { Exception } from '@adonisjs/core/exceptions'
import { OutsideFailure } from '#exceptions/outside_failure'

export class SolverMissing extends Exception {
  static status = 409
  static code = 'E_SOLVER_MISSING'
  static message = 'This school has no solver'
}

/**
 * The network, the service itself, or an answer that means nothing
 */
export class SolverUnreachable extends OutsideFailure {
  static code = 'E_SOLVER_UNREACHABLE'
  static message = 'The solver does not answer'
}

export class SolverKeyRefused extends OutsideFailure {
  static code = 'E_SOLVER_KEY_REFUSED'
  static message = 'The solver refuses the key of this school'
}

export class SolverBusy extends OutsideFailure {
  static code = 'E_SOLVER_BUSY'
  static message = 'The solver has too much to do'
}

export class SolverIncompatible extends OutsideFailure {
  static code = 'E_SOLVER_INCOMPATIBLE'
  static message = 'The solver and Gadia do not have compatible versions'
}

/**
 * The solver restarted, or erased the calculation
 */
export class SolverForgot extends OutsideFailure {
  static code = 'E_SOLVER_FORGOT'
  static message = 'The solver does not know this calculation'
}

/**
 * Two lessons at the same place, or something that Gadia never asked for
 */
export class InvalidGrid extends OutsideFailure {
  static code = 'E_INVALID_GRID'
  static message = 'The timetable of the solver is not valid'
}

export class CalculationOpen extends Exception {
  static status = 409
  static code = 'E_CALCULATION_OPEN'
  static message = 'A calculation is already under way'
}

/**
 * Nothing to stop, nothing to read or nothing to accept any more
 */
export class CalculationClosed extends Exception {
  static status = 409
  static code = 'E_CALCULATION_CLOSED'
  static message = 'This calculation does not accept this any more'
}

/**
 * The check of the draft says what is missing
 */
export class CalculationBlocked extends Exception {
  static status = 409
  static code = 'E_CALCULATION_BLOCKED'
  static message = 'Something is missing in this draft to calculate it'
}

/**
 * The solver refuses the data. It tells which kinds of problems there are,
 * never a value.
 */
export class SolverRefused extends OutsideFailure {
  static code = 'E_SOLVER_REFUSED'
  static message = 'The solver refuses this request'

  constructor(readonly reasons: string[]) {
    super()
  }
}
