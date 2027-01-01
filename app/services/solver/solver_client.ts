import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import {
  SOLVER_PROTOCOL,
  SOLVER_STAGES,
  type SolverCalculationRequest,
  type SolverCapabilities,
  type SolverCheckResult,
  type SolverClasses,
  type SolverClassesRequest,
  type SolverElectives,
  type SolverElectivesRequest,
  type SolverPlacement,
  type SolverProblem,
  type SolverProgress,
  type SolverRepairRequest,
  type SolverRepairResult,
  type SolverResult,
} from '#contracts/solver'
import {
  SolverBusy,
  SolverForgot,
  SolverIncompatible,
  SolverKeyRefused,
  SolverRefused,
  SolverUnreachable,
} from '#exceptions/solver_exceptions'
import type { SolverSettings } from '#services/solver/solver_settings'
import {
  solverCapabilitiesValidator,
  solverCheckValidator,
  solverClassesValidator,
  solverElectivesValidator,
  solverProgressValidator,
  solverRefusalValidator,
  solverRepairValidator,
  solverResultValidator,
} from '#validators/solver'

interface Call {
  method: 'GET' | 'POST' | 'DELETE'
  path: string

  /**
   * Already compressed
   */
  content?: Buffer
  timeoutMs: number
}

const compress = promisify(gzip)

/**
 * Prepares a message once, to send it as it is as many times as needed.
 */
export const pack = (message: object) => compress(JSON.stringify(message))

export const packCalculation = (request: Omit<SolverCalculationRequest, 'protocolVersion'>) =>
  pack({ protocolVersion: SOLVER_PROTOCOL, ...request })

const MOST_BYTES = 8 * 1024 * 1024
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
  return size === 0 ? null : JSON.parse(Buffer.concat(parts).toString('utf8'))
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
   * Looks for contradictions. Finding none proves nothing. With a timetable, also tells
   * why it cannot be improved.
   */
  async check(problem: SolverProblem, timetable?: SolverPlacement[]): Promise<SolverCheckResult> {
    const answer = await this.call({
      method: 'POST',
      path: '/v1/checks',
      content: await pack({ protocolVersion: SOLVER_PROTOCOL, problem, timetable }),
      timeoutMs: this.timeouts.checkMs,
    })
    const [error, result] = await solverCheckValidator.tryValidate(answer)
    if (error) throw new SolverUnreachable()
    return result
  }

  /**
   * Sending the same calculation again changes nothing.
   */
  async start(content: Buffer) {
    await this.call({
      method: 'POST',
      path: '/v1/calculations',
      content,
      timeoutMs: this.timeouts.checkMs,
    })
  }

  async follow(id: string): Promise<SolverProgress> {
    const answer = await this.call({
      method: 'GET',
      path: `/v1/calculations/${id}`,
      timeoutMs: this.timeouts.quickMs,
    })
    const [error, progress] = await solverProgressValidator.tryValidate(answer)
    if (error) throw new SolverUnreachable()
    const { status, stage, best } = progress
    return {
      status,
      stage: SOLVER_STAGES.find((known) => known === stage) ?? null,
      unplacedCount: best?.unplacedCount ?? null,
    }
  }

  /**
   * Its best timetable stays.
   */
  async stop(id: string) {
    await this.call({
      method: 'POST',
      path: `/v1/calculations/${id}/stop`,
      timeoutMs: this.timeouts.quickMs,
    })
  }

  async readResult(id: string): Promise<SolverResult> {
    const answer = await this.call({
      method: 'GET',
      path: `/v1/calculations/${id}/result`,
      timeoutMs: this.timeouts.checkMs,
    })
    const [error, result] = await solverResultValidator.tryValidate(answer)
    if (error) throw new SolverUnreachable()
    return result
  }

  /**
   * Waits a little longer than the search itself.
   */
  async repair(request: SolverRepairRequest): Promise<SolverRepairResult> {
    const answer = await this.call({
      method: 'POST',
      path: '/v1/repairs',
      content: await pack({ protocolVersion: SOLVER_PROTOCOL, ...request }),
      timeoutMs: request.settings.maxMilliseconds + this.timeouts.quickMs,
    })
    const [error, result] = await solverRepairValidator.tryValidate(answer)
    if (error) throw new SolverUnreachable()
    return result
  }

  async makeElectives(request: SolverElectivesRequest): Promise<SolverElectives> {
    const answer = await this.call({
      method: 'POST',
      path: '/v1/electives',
      content: await pack({ protocolVersion: SOLVER_PROTOCOL, ...request }),
      timeoutMs: request.settings.maxMilliseconds + this.timeouts.quickMs,
    })
    const [error, result] = await solverElectivesValidator.tryValidate(answer)
    if (error) throw new SolverUnreachable()
    return result
  }

  async makeClasses(request: SolverClassesRequest): Promise<SolverClasses> {
    const answer = await this.call({
      method: 'POST',
      path: '/v1/classes',
      content: await pack({ protocolVersion: SOLVER_PROTOCOL, ...request }),
      timeoutMs: request.settings.maxMilliseconds + this.timeouts.quickMs,
    })
    const [error, result] = await solverClassesValidator.tryValidate(answer)
    if (error) throw new SolverUnreachable()
    return result
  }

  async erase(id: string) {
    await this.call({
      method: 'DELETE',
      path: `/v1/calculations/${id}`,
      timeoutMs: this.timeouts.quickMs,
    })
  }

  private async call(call: Call): Promise<unknown> {
    const { status, body } = await this.send(call)
    return status >= 200 && status <= 299 ? body : this.refuse(status, body)
  }

  /**
   * The cause of a failure is not kept: it could hold the address or the key.
   */
  private async send({ method, path, content, timeoutMs }: Call) {
    const { url, key } = this.settings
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
    if (refusal.code === 'not_found') throw new SolverForgot()
    const reasons = [...new Set([refusal.code, ...refusal.errors.map(({ code }) => code)])]
    if (reasons.includes('unsupported_version')) throw new SolverIncompatible()
    throw new SolverRefused(reasons)
  }
}
