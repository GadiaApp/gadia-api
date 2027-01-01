import { randomUUID } from 'node:crypto'
import type { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { CalculationBlocked, CalculationClosed, SolverMissing } from '#exceptions/solver_exceptions'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import FollowCalculationJob from '#jobs/follow_calculation_job'
import Calculation, { isUnderWay, OPEN_CALCULATIONS } from '#models/calculation'
import Timetable from '#models/timetable'
import { dropAgreements } from '#services/conflict_agreements'
import DayGrid from '#services/day_grid'
import { describeName } from '#services/names'
import { inTransaction } from '#services/queue_service'
import { findTooMany, type Keeps, prepareDraft, readProblem } from '#services/solver/draft_check'
import { type Move, planMoves } from '#services/solver/calculation_result'
import { isOldSolver, knowsRecess, withoutUnknown } from '#services/solver/known_by_solver'
import {
  listIgnored,
  type Preference,
  type PreferenceLevels,
  readPreferences,
  savePreferences,
  weigh,
} from '#services/solver/preferences'
import { canProtect, nameProtected, type Protected } from '#services/solver/protection'
import type { RuleFamily } from '#services/solver/relaxing'
import SolverClient, { packCalculation } from '#services/solver/solver_client'
import { solverSettings } from '#services/solver/solver_settings'
import { lockRow } from '#services/structure_change'
import TimetableManager, { lockDraft } from '#services/timetable_manager'

interface CalculationInput {
  maxSeconds: number
  levels: PreferenceLevels
  keeps: Keeps
  relaxed?: RuleFamily[]
  protects?: Protected[]
}

const KEPT_DAYS = 30
const MOST_SEEDS = 2 ** 31

function openClient() {
  const settings = solverSettings()
  if (!settings) throw new SolverMissing()
  return new SolverClient(settings)
}

/**
 * What the screens need before a calculation. "problem" is the code of the
 * failure when the solver does not answer, and "ignored" the preferences that it is too
 * old to know.
 */
export async function describeSolver() {
  const open = await Calculation.query()
    .whereIn('state', [...OPEN_CALCULATIONS])
    .preload('author')
    .first()
  const busy = open && {
    timetableId: open.timetableId,
    author: describeName(open.author),
    startedAt: open.createdAt.toUTC().toISO()!,
    maxSeconds: open.maxSeconds,
  }
  const shared = { levels: await readPreferences(), busy }
  const unknown = {
    mostSeconds: null,
    knowsRecess: true,
    canProtect: false,
    ignored: [] as Preference[],
  }
  const settings = solverSettings()
  if (!settings) return { isSet: false, problem: null, ...unknown, ...shared }
  try {
    const capabilities = await new SolverClient(settings).readCapabilities()
    return {
      isSet: true,
      problem: null,
      mostSeconds: capabilities.limits.calculationSeconds,
      knowsRecess: knowsRecess(capabilities),
      canProtect: canProtect(capabilities),
      ignored: listIgnored(capabilities.preferences),
      ...shared,
    }
  } catch (error: any) {
    return { isSet: true, problem: String(error.code), ...unknown, ...shared }
  }
}

/**
 * Keeps the whole request before anything leaves: it can be sent again after a
 * failure. The database accepts one calculation at a time.
 */
export async function planCalculation(authorId: string) {
  const client = openClient()
  const capabilities = await client.readCapabilities()
  const { limits, preferences } = capabilities
  const isOld = isOldSolver(capabilities)
  return async (
    timetableId: string,
    { maxSeconds, levels, keeps, relaxed = [], protects = [] }: CalculationInput,
    trx: TransactionClientContract
  ) => {
    await lockDraft(timetableId, trx)
    const { problem, previousTimetable, names, missing, leftOut, fingerprints, stepsPerHour } =
      withoutUnknown(
        await prepareDraft(timetableId, { keeps, relaxed }, { isOld, client: trx }),
        capabilities
      )
    if (missing.length > 0 || findTooMany(problem, limits).length > 0)
      throw new CalculationBlocked()
    if (protects.length > 0 && !canProtect(capabilities)) throw new CalculationBlocked()
    const id = randomUUID()
    const seconds = Math.min(maxSeconds, limits.calculationSeconds)
    const request = await packCalculation({
      id,
      kind: 'timetable',
      problem,
      preferences: { weights: weigh(levels, preferences, stepsPerHour) },
      settings: { maxSeconds: seconds, seed: Math.floor(Math.random() * MOST_SEEDS) },
      previousTimetable,
      ...(protects.length > 0 && { protected: nameProtected(protects) }),
    })
    const values = {
      id,
      timetableId,
      authorId,
      maxSeconds: seconds,
      request,
      leftOut,
      relaxed,
      protects,
      fingerprints,
    }
    await Calculation.create({ ...values, state: 'waiting', names: names.list() }, { client: trx })
    await savePreferences(levels, trx)
    await FollowCalculationJob.dispatch({ calculationId: id, turn: 0 }).with(inTransaction(trx))
    return id
  }
}

export async function findCalculation(id: string) {
  const calculation = await Calculation.find(id)
  if (!calculation) throw new StructureNotFound()
  return calculation
}

export async function describeCalculation(calculation: Calculation) {
  await calculation.load('author')
  const { id, timetableId, state, stage, unplacedCount, maxSeconds, outcome, failure } = calculation
  const { createdAt, endedAt, leftOut, relaxed, protects, findings } = calculation
  const { silentSince, places, bests } = calculation
  return {
    id,
    timetableId,
    state,
    stage,
    unplacedCount,
    maxSeconds,
    outcome,
    failure,
    bests,
    author: describeName(calculation.author),
    startedAt: createdAt.toUTC().toISO()!,
    endedAt: endedAt?.toUTC().toISO() ?? null,
    isSilent: silentSince !== null,
    canBeAccepted: state === 'finished' && (places?.placed.length ?? 0) > 0,
    leftOut,
    relaxed,
    protects,
    findings: findings ?? [],
  }
}

/**
 * The last calculation of a draft.
 */
export async function readLast(timetableId: string) {
  const timetable = await Timetable.find(timetableId)
  if (!timetable) throw new StructureNotFound()
  const last = await Calculation.query().where({ timetableId }).orderBy('createdAt', 'desc').first()
  return last && describeCalculation(last)
}

/**
 * The best timetable found so far comes with the next news.
 */
export async function stopCalculation(id: string, trx: TransactionClientContract) {
  const calculation = await lockRow(Calculation, id, trx)
  if (!isUnderWay(calculation.state)) throw new CalculationClosed()
  await calculation.merge({ state: 'stopping' }).save()
  return calculation.timetableId
}

/**
 * The next job finds nothing, and asks the solver to forget it too.
 */
export async function removeCalculation(id: string, trx: TransactionClientContract) {
  const calculation = await lockRow(Calculation, id, trx)
  await calculation.delete()
  return calculation.timetableId
}

/**
 * Writes the places in one go: a timetable has hundreds of lessons.
 */
async function writeMoves(
  moves: Map<string, Move>,
  copies: Map<string, string>,
  trx: TransactionClientContract
) {
  const rows = [...moves].map(([lessonId, { placement, roomIds }]) => ({
    id: copies.get(lessonId)!,
    weekday: placement?.weekday ?? null,
    starts: placement?.startMinute ?? null,
    ends: placement?.endMinute ?? null,
    week: placement && placement.weeks !== 3 ? ['a', 'b'][placement.weeks - 1] : null,
    rooms: roomIds,
  }))
  await trx.rawQuery(
    `update lessons set weekday = moved.weekday, start_minute = moved.starts,
       end_minute = moved.ends, updated_at = now(),
       placed_week = case when lessons.weeks = 'either' then moved.week end
     from jsonb_to_recordset(?::jsonb)
       as moved(id uuid, weekday int, starts int, ends int, week text)
     where lessons.id = moved.id`,
    [JSON.stringify(rows)]
  )
  const ids = rows.map(({ id }) => id)
  await trx.from('lesson_rooms').whereIn('lesson_id', ids).delete()
  const rooms = rows.flatMap((row) => row.rooms.map((roomId) => ({ id: row.id, room: roomId })))
  await trx.rawQuery(
    `insert into lesson_rooms (lesson_id, room_id)
     select id, room from jsonb_to_recordset(?::jsonb) as chosen(id uuid, room uuid)`,
    [JSON.stringify(rooms)]
  )
  await dropAgreements(ids, trx)
}

/**
 * Makes a new draft from what was found. The one it started from stays as it is:
 * its year is locked by the copy, so its lessons are read after that.
 */
export async function acceptCalculation(id: string, name: string, trx: TransactionClientContract) {
  const { timetableId } = await findCalculation(id)
  const from = await Timetable.findOrFail(timetableId, { client: trx })
  const { timetable, copies } = await new TimetableManager(trx).make(from.schoolYearId, {
    name,
    fromId: from.id,
  })
  const { source } = await readProblem(timetableId, trx)
  const calculation = await lockRow(Calculation, id, trx)
  const { state, places } = calculation
  if (state !== 'finished' || !places || places.placed.length === 0) throw new CalculationClosed()
  const roomIds = new Set(source.rooms.map((room) => room.id))
  const grid = new DayGrid(source.data.slots)
  await writeMoves(planMoves(source.data.lessons, grid, roomIds, places), copies, trx)
  await timetable.merge({ calculationId: id }).save()
  await calculation.merge({ state: 'accepted', places: null }).save()
  return timetable.id
}

/**
 * Erases what nobody accepted. Returns how many.
 */
export async function purgeCalculations(now: DateTime): Promise<number> {
  return db.transaction(async (trx) => {
    const old = await Calculation.query({ client: trx })
      .whereNotNull('endedAt')
      .where('endedAt', '<=', now.minus({ days: KEPT_DAYS }).toJSDate())
      .forUpdate()
    for (const calculation of old) await calculation.delete()
    return old.length
  })
}
