import { SolverBusy, SolverMissing } from '#exceptions/solver_exceptions'
import SolverClient from '#services/solver/solver_client'
import { solverSettings } from '#services/solver/solver_settings'

/**
 * Makes a function that asks the solver and waits for its answer. A whole
 * timetable stays in memory meanwhile: the function runs once at a time.
 */
export function oneAtATime<Input extends unknown[], Answer>(
  ask: (client: SolverClient, ...input: Input) => Promise<Answer>
) {
  let isRunning = false
  return async (...input: Input): Promise<Answer> => {
    const settings = solverSettings()
    if (!settings) throw new SolverMissing()
    if (isRunning) throw new SolverBusy()
    isRunning = true
    try {
      return await ask(new SolverClient(settings), ...input)
    } finally {
      isRunning = false
    }
  }
}
