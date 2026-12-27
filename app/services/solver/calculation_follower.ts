import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { DateTime } from 'luxon'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { SolverCalculationRequest } from '#contracts/solver'
import {
  InvalidGrid,
  SolverForgot,
  SolverIncompatible,
  SolverKeyRefused,
  SolverRefused,
} from '#exceptions/solver_exceptions'
import { OutsideFailure } from '#exceptions/outside_failure'
import FollowCalculationJob from '#jobs/follow_calculation_job'
import Calculation, { type CalculationFailure, isUnderWay } from '#models/calculation'
import { inTransaction } from '#services/queue_service'
import { describeFinding } from '#services/solver/findings'
import { readGrid } from '#services/solver/found_grid'
import SolverClient from '#services/solver/solver_client'
import SolverNames from '#services/solver/solver_names'
import { solverSettings } from '#services/solver/solver_settings'

type News = Partial<
  Pick<
    Calculation,
    | 'state'
    | 'stage'
    | 'unplacedCount'
    | 'outcome'
    | 'failure'
    | 'places'
    | 'findings'
    | 'silentSince'
  >
>

const expand = promisify(gunzip)

const MOST_BESTS = 20
const PAUSE_SECONDS = 3
const LONGEST_PAUSE_SECONDS = 60
const MOST_SILENCE = { minutes: 30 }

/**
 * Time that a calculation can wait behind those of other schools
 */
const MOST_WAIT = { hours: 6 }

const fail = (failure: CalculationFailure): News => ({ state: 'failed', failure })

/**
 * Null for a failure that may not last.
 */
function lastingFailure(error: OutsideFailure): CalculationFailure | null {
  if (error instanceof SolverKeyRefused) return 'KEY_REFUSED'
  if (error instanceof SolverIncompatible) return 'INCOMPATIBLE'
  if (error instanceof SolverRefused) return 'REFUSED'
  return error instanceof InvalidGrid ? 'INVALID_GRID' : null
}

/**
 * Longer and longer pauses while the solver does not answer
 */
function pauseAfter({ silentSince }: Calculation, now: DateTime) {
  const silence = silentSince ? now.diff(silentSince).as('seconds') / 4 : 0
  return Math.round(Math.min(LONGEST_PAUSE_SECONDS, Math.max(PAUSE_SECONDS, silence)))
}

/**
 * Asks once for news of a calculation, writes them, and plans the next time. The
 * network is never used while a row is locked.
 */
export default class CalculationFollower {
  constructor(private now = DateTime.now()) {}

  async run(id: string, turn: number) {
    const known = await Calculation.find(id)
    if (!known) return this.erase(id)
    if (!isUnderWay(known.state) || known.turn !== turn) return
    const news = await this.ask(known)
    const isOver = await this.save(id, turn, news)
    if (isOver) await this.erase(id)
  }

  /**
   * After the last attempt of a job, for a failure of Gadia itself.
   */
  async giveUp(id: string) {
    await db.transaction(async (trx) => {
      const row = await Calculation.query({ client: trx }).where({ id }).forUpdate().first()
      if (row && isUnderWay(row.state)) await this.close(row, fail('UNEXPECTED'))
    })
    await this.erase(id)
  }

  private async ask(calculation: Calculation): Promise<News> {
    const { id, state, maxSeconds, createdAt } = calculation
    const settings = solverSettings()
    if (!settings) return fail('NO_SOLVER')
    if (this.now > createdAt.plus({ seconds: maxSeconds }).plus(MOST_WAIT)) return fail('TOO_LONG')
    const client = new SolverClient(settings)
    try {
      if (state === 'waiting') return await this.send(client, calculation)
      if (state === 'stopping') await client.stop(id)
      const { status, stage, unplacedCount } = await client.follow(id)
      if (status === 'failed') return fail('SOLVER_FAILED')
      if (status === 'finished') return await this.receive(client, calculation)
      return { stage, unplacedCount, silentSince: null }
    } catch (error) {
      if (error instanceof SolverForgot)
        return state === 'stopping' ? fail('INTERRUPTED') : { state: 'waiting', silentSince: null }
      if (!(error instanceof OutsideFailure)) throw error
      return this.judge(calculation, error)
    }
  }

  private async send(client: SolverClient, { id, request }: Calculation): Promise<News> {
    await client.start(request!)
    logger.info({ calculationId: id, bytes: request!.length }, 'Calculation sent to the solver')
    return { state: 'running', stage: null, unplacedCount: null, silentSince: null }
  }

  private judge({ silentSince }: Calculation, error: OutsideFailure): News {
    const failure = lastingFailure(error)
    if (failure) return fail(failure)
    const since = silentSince ?? this.now
    return this.now > since.plus(MOST_SILENCE) ? fail('UNREACHABLE') : { silentSince: since }
  }

  private async receive(client: SolverClient, calculation: Calculation): Promise<News> {
    const { outcome, placements, explanations } = await client.readResult(calculation.id)
    const text = await expand(calculation.request!)
    const { problem } = JSON.parse(text.toString('utf8')) as SolverCalculationRequest
    const names = SolverNames.from(calculation.names!)
    const places = readGrid(problem, placements, names)
    const unplacedCount = places.unplacedIds.length
    if (outcome === 'complete' && unplacedCount > 0) throw new InvalidGrid()
    return {
      state: 'finished',
      outcome,
      places,
      unplacedCount,
      findings: explanations.map((one) => describeFinding(names, one)),
    }
  }

  /**
   * Tells whether the solver can forget the calculation. Somebody may have asked
   * to stop meanwhile: this is not lost.
   */
  private async save(id: string, turn: number, news: News) {
    return db.transaction(async (trx) => {
      const row = await Calculation.query({ client: trx }).where({ id }).forUpdate().first()
      if (!row) return true
      if (!isUnderWay(row.state) || row.turn !== turn) return false
      if (news.state === 'finished' || news.state === 'failed') {
        await this.close(row, news)
        return true
      }
      const { unplacedCount } = news
      const isBetter =
        typeof unplacedCount === 'number' && unplacedCount !== row.bests.at(-1)?.unplacedCount
      if (isBetter)
        row.bests = [...row.bests, { foundAt: this.now.toUTC().toISO()!, unplacedCount }].slice(
          -MOST_BESTS
        )
      const state = row.state === 'stopping' ? 'stopping' : (news.state ?? row.state)
      await row.merge({ ...news, state, turn: turn + 1 }).save()
      await FollowCalculationJob.dispatch({ calculationId: id, turn: row.turn })
        .in(`${pauseAfter(row, this.now)}s`)
        .with(inTransaction(trx))
      return false
    })
  }

  private async close(row: Calculation, news: News) {
    const over = { request: null, names: null, stage: null, silentSince: null }
    await row.merge({ ...news, ...over, endedAt: this.now }).save()
    const { id: calculationId, failure, outcome } = row
    if (failure) logger.warn({ calculationId, failure }, 'Calculation failed')
    else logger.info({ calculationId, outcome }, 'Calculation finished')
  }

  /**
   * Without an answer, the solver erases everything by itself after a day.
   */
  private async erase(id: string) {
    const settings = solverSettings()
    if (!settings) return
    try {
      await new SolverClient(settings).erase(id)
    } catch (error) {
      if (!(error instanceof OutsideFailure)) throw error
      if (!(error instanceof SolverForgot))
        logger.warn({ calculationId: id, code: error.code }, 'Calculation not erased by the solver')
    }
  }
}
