import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import {
  SOLVER_PROTOCOL,
  type SolverCapabilities,
  type SolverCheckResult,
  type SolverProblem,
} from '#contracts/solver'
import {
  SolverBusy,
  SolverIncompatible,
  SolverKeyRefused,
  SolverRefused,
  SolverUnreachable,
} from '#exceptions/solver_exceptions'
import type { SolverSettings } from '#services/solver/solver_settings'
import {
  solverCapabilitiesValidator,
  solverCheckValidator,
  solverRefusalValidator,
} from '#validators/solver'

interface Call {
  method: 'GET' | 'POST'
  path: string
  body?: object
  timeoutMs: number
}

const compress = promisify(gzip)
const MOST_BYTES = 2 * 1024 * 1024
const TIMEOUTS = { quickMs: 5000, checkMs: 20_000 }
const BUSY = new Set(['too_many_requests', 'too_many_calculations', 'unavailable'])

/**
 * Reads an answer, and gives up as soon as it is too long.
 */
async function readBody(answer: Response): Promise<unknown> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of answer.body ?? []) {
    size += part.length
    if (size > MOST_BYTES) throw new Error('The answer is too long')
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

/**
 * Talks to the solver. Gadia always starts the exchange, and trusts nothing that
 * it has not checked: an answer that means nothing counts as a failure.
 */
export default class SolverClient {
  private timeouts: typeof TIMEOUTS

  constructor(
    private settings: SolverSettings,
    timeouts: Partial<typeof TIMEOUTS> = {}
  ) {
    this.timeouts = { ...TIMEOUTS, ...timeouts }
  }

  /**
   * Refuses a solver that does not speak like Gadia.
   */
  async readCapabilities(): Promise<SolverCapabilities> {
    const answer = await this.call({
      method: 'GET',
      path: '/v1/capabilities',
      timeoutMs: this.timeouts.quickMs,
    })
    const [error, capabilities] = await solverCapabilitiesValidator.tryValidate(answer)
    if (error) throw new SolverUnreachable()
    if (!capabilities.protocolVersions.includes(SOLVER_PROTOCOL)) throw new SolverIncompatible()
    return capabilities
  }

  /**
   * Looks for contradictions. Finding none proves nothing.
   */
  async check(problem: SolverProblem): Promise<SolverCheckResult> {
    const answer = await this.call({
      method: 'POST',
      path: '/v1/checks',
      body: { protocolVersion: SOLVER_PROTOCOL, problem },
      timeoutMs: this.timeouts.checkMs,
    })
    const [error, result] = await solverCheckValidator.tryValidate(answer)
    if (error) throw new SolverUnreachable()
    return result
  }

  private async call(call: Call): Promise<unknown> {
    const { status, body } = await this.send(call)
    return status >= 200 && status <= 299 ? body : this.refuse(status, body)
  }

  /**
   * The cause of a failure is not kept: it could hold the address or the key.
   */
  private async send({ method, path, body, timeoutMs }: Call) {
    const { url, key } = this.settings
    const content = body && (await compress(JSON.stringify(body)))
    try {
      const answer = await fetch(`${url}${path}`, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${key}`,
          ...(content && { 'content-type': 'application/json', 'content-encoding': 'gzip' }),
        },
        body: content,
      })
      return { status: answer.status, body: await readBody(answer) }
    } catch {
      throw new SolverUnreachable()
    }
  }

  private async refuse(status: number, body: unknown): Promise<never> {
    if (status === 401 || status === 403) throw new SolverKeyRefused()
    const [, refusal] = await solverRefusalValidator.tryValidate(body)
    if (!refusal) throw new SolverUnreachable()
    if (BUSY.has(refusal.code)) throw new SolverBusy()
    const reasons = [...new Set([refusal.code, ...refusal.errors.map(({ code }) => code)])]
    if (reasons.includes('unsupported_version')) throw new SolverIncompatible()
    throw new SolverRefused(reasons)
  }
}
