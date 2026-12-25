import type { HttpContext } from '@adonisjs/core/http'
import { InUse } from '#exceptions/structure_exceptions'
import TermPlan from '#models/term_plan'
import SchoolCalendar from '#services/school_calendar'
import { changeStructure } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { newTermPlanValidator, termPlanChangeValidator } from '#validators/structure'

export default class TermPlansController {
  async create(ctx: HttpContext) {
    const { params, ...content } = await ctx.request.validateUsing(newTermPlanValidator)
    return changeStructure(ctx, async (trx) => {
      const { id } = await new SchoolCalendar(trx).createPlan(params.id, content)
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, version, ...content } = await ctx.request.validateUsing(termPlanChangeValidator)
    await changeStructure(ctx, async (trx) => {
      await new SchoolCalendar(trx).changePlan(params.id, version, content)
      return { id: params.id }
    })
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        await new SchoolCalendar(trx).removePart(TermPlan, params.id)
        return { id: params.id }
      },
      InUse
    )
    return null
  }
}
