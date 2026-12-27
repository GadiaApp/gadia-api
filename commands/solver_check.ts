import { BaseCommand } from '@adonisjs/core/ace'
import {
  SolverBusy,
  SolverIncompatible,
  SolverKeyRefused,
  SolverMissing,
  SolverUnreachable,
} from '#exceptions/solver_exceptions'
import SolverClient from '#services/solver/solver_client'
import { solverSettings } from '#services/solver/solver_settings'

/**
 * Read by the `gadia` command: a word stays the same when a sentence changes
 */
const REASONS = [
  { problem: SolverMissing, reason: 'missing' },
  { problem: SolverKeyRefused, reason: 'key' },
  { problem: SolverIncompatible, reason: 'version' },
  { problem: SolverBusy, reason: 'busy' },
  { problem: SolverUnreachable, reason: 'connection' },
]

export default class SolverCheck extends BaseCommand {
  static commandName = 'solver:check'
  static description = 'Check that the solver answers and accepts the key of this school'
  static options = { startApp: true }

  async run() {
    try {
      const settings = solverSettings()
      if (!settings) throw new SolverMissing()
      await new SolverClient(settings).readCapabilities()
    } catch (error) {
      const known = REASONS.find(({ problem }) => error instanceof problem)
      if (!known || !(error instanceof Error)) throw error
      throw new Error(`${known.reason}: ${error.message}`)
    }
    this.logger.log('OK')
  }
}
