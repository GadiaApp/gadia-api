import env from '#start/env'
import { readSolverSettings } from '#services/solver/solver_settings'

/**
 * Without a solver, the timetables are only built by hand.
 */
export default {
  server: readSolverSettings({ url: env.get('SOLVER_URL'), key: env.get('SOLVER_KEY') }),
}
