import config from '@adonisjs/core/services/config'

export interface SolverSettings {
  /**
   * Without a final slash
   */
  url: string
  key: string
}

interface Values {
  url?: string
  key?: string
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
const KEY = /^[\x21-\x7e]{16,500}$/

/**
 * Reads the solver, that a school may not have. A half of the settings is
 * refused at the start. Errors never contain a value: the key is a secret.
 */
export function readSolverSettings({ url, key }: Values): SolverSettings | null {
  if (!url && !key) return null
  if (!url) throw new Error('"SOLVER_URL" is missing')
  if (!key) throw new Error('"SOLVER_KEY" is missing')
  if (!KEY.test(key)) throw new Error('"SOLVER_KEY" is not a key of the solver')

  const parsed = URL.canParse(url) ? new URL(url) : null
  const isSafe =
    parsed?.protocol === 'https:' || (parsed?.protocol === 'http:' && LOCAL.has(parsed.hostname))
  if (!parsed || !isSafe || parsed.href !== `${parsed.origin}/`) {
    throw new Error(
      '"SOLVER_URL" must be an address such as https://solver.example.org, without a path. ' +
        'Only a solver on this very computer can do without https'
    )
  }
  return { url: parsed.origin, key }
}

export const solverSettings = () => config.get<SolverSettings | null>('solver.server')
