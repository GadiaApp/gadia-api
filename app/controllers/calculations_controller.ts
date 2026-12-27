import type { HttpContext } from '@adonisjs/core/http'
import { CalculationClosed } from '#exceptions/solver_exceptions'
import {
  acceptCalculation,
  describeCalculation,
  describeSolver,
  findCalculation,
  planCalculation,
  readLast,
  removeCalculation,
  stopCalculation,
} from '#services/solver/calculations'
import { compareResult } from '#services/solver/calculation_result'
import { changeTimetable } from '#services/timetable_change'
import { acceptanceValidator, newCalculationValidator } from '#validators/calculations'
import { idValidator } from '#validators/id'

/**
 * Timetables calculated by the solver. Only identifiers and numbers leave: a
 * draft names no pupil.
 */
export default class CalculationsController {
  async solver({ showsNobody }: HttpContext) {
    showsNobody()
    return describeSolver()
  }

  async create(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(newCalculationValidator)
    const start = await planCalculation(ctx.signedIn.account.personId)
    const { calculationId } = await changeTimetable(
      ctx,
      async (trx) => ({ id: params.id, calculationId: await start(params.id, input, trx) }),
      params.id
    )
    return { id: calculationId }
  }

  /**
   * Null when the draft was never calculated
   */
  async last({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    return readLast(params.id)
  }

  async stop(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeTimetable(ctx, async (trx) => ({ id: await stopCalculation(params.id, trx) }))
    return null
  }

  async result({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    const calculation = await findCalculation(params.id)
    if (calculation.state !== 'finished') throw new CalculationClosed()
    return {
      calculation: await describeCalculation(calculation),
      ...(await compareResult(calculation)),
    }
  }

  async accept(ctx: HttpContext) {
    const { params, name } = await ctx.request.validateUsing(acceptanceValidator)
    return changeTimetable(ctx, async (trx) => ({
      id: await acceptCalculation(params.id, name, trx),
    }))
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeTimetable(ctx, async (trx) => ({ id: await removeCalculation(params.id, trx) }))
    return null
  }
}
