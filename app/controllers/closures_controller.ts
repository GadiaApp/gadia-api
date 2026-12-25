import type { HttpContext } from '@adonisjs/core/http'
import ClosedPeriod from '#models/closed_period'
import SchoolCalendar from '#services/school_calendar'
import { changeStructure } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { closureChangeValidator, newClosureValidator } from '#validators/structure'

export default class ClosuresController {
  async create(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(newClosureValidator)
    return changeStructure(ctx, async (trx) => {
      const { id } = await new SchoolCalendar(trx).createClosure(params.id, values)
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(closureChangeValidator)
    await changeStructure(ctx, async (trx) => {
      await new SchoolCalendar(trx).changeClosure(params.id, values)
      return { id: params.id }
    })
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(ctx, async (trx) => {
      await new SchoolCalendar(trx).removePart(ClosedPeriod, params.id)
      return { id: params.id }
    })
    return null
  }
}
