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
