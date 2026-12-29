import type { HttpContext } from '@adonisjs/core/http'
import { readSlots, readWeeks, saveSlots, saveWeeks } from '#services/school_hours'
import { changeStructure } from '#services/structure_change'
import { alternate } from '#services/year_weeks'
import { idValidator } from '#validators/id'
import { slotsValidator, weeksValidator } from '#validators/timetables'

/**
 * Hours of the days, and weeks A and B
 */
export default class SchoolHoursController {
  async slots({ request }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    return readSlots(params.id)
  }

  async updateSlots(ctx: HttpContext) {
    const {
      params,
      acceptsUnplaced = false,
      stepsPerHour = 1,
      insideStarts = 'uneven',
      version,
      ...input
    } = await ctx.request.validateUsing(slotsValidator)
    const builders = ctx.signedIn.rights.of('timetable.build')
    const canBuild = builders.length > 0
    const { unplaced } = await changeStructure(ctx, async (trx) => {
      const slots = input.slots.map(({ canStartInside = false, ...hour }) => ({
        ...hour,
        canStartInside,
      }))
      const change = { version, slots, stepsPerHour, insideStarts, acceptsUnplaced, canBuild }
      const saved = await saveSlots(params.id, change, trx)
      for (const id of saved.timetableIds)
        await ctx.changed(trx, { kind: 'timetable', id }, builders)
      return { id: params.id, unplaced: saved.unplaced }
    })
    return { unplaced }
  }

  async weeks({ request }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    return readWeeks(params.id)
  }

  /**
   * Alternates the letters again, without saving anything.
   */
  async proposeWeeks({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    const { weeks } = await readWeeks(params.id)
    return alternate(weeks)
  }

  async updateWeeks(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(weeksValidator)
    await changeStructure(ctx, async (trx) => {
      await saveWeeks(params.id, input, trx)
      return { id: params.id }
    })
    return null
  }
}
