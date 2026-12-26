import type { HttpContext } from '@adonisjs/core/http'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import ClosedPeriod from '#models/closed_period'
import SchoolYear from '#models/school_year'
import { readOfficialCalendar } from '#services/official_calendar'
import SchoolCalendar, { daysOf } from '#services/school_calendar'
import { changeStructure } from '#services/structure_change'
import { idValidator } from '#validators/id'
import {
  closureChangeValidator,
  closureListValidator,
  newClosureValidator,
  officialClosuresValidator,
} from '#validators/structure'

export default class ClosuresController {
  async create(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(newClosureValidator)
    return changeStructure(ctx, async (trx) => {
      const { id } = await new SchoolCalendar(trx).createClosure(params.id, values)
      return { id }
    })
  }

  /**
   * Reads the official calendar and says what the year already has. Changes
   * nothing: the school chooses first.
   */
  async readOfficial({ request, showsNobody }: HttpContext) {
    const { params, academy } = await request.validateUsing(officialClosuresValidator)
    showsNobody()
    const year = await SchoolYear.query().where('id', params.id).preload('closures').first()
    if (!year) throw new StructureNotFound()
    const known = new Set(year.closures.map(daysOf))
    const official = await readOfficialCalendar(academy, year)
    return official.map((closure) => ({ ...closure, isKnown: known.has(daysOf(closure)) }))
  }

  async createMany(ctx: HttpContext) {
    const { params, closures } = await ctx.request.validateUsing(closureListValidator)
    const { added } = await changeStructure(ctx, async (trx) => ({
      id: params.id,
      added: await new SchoolCalendar(trx).createClosures(params.id, closures),
    }))
    return { added }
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
