import type { HttpContext } from '@adonisjs/core/http'
import { changeTimetable } from '#services/timetable_change'
import { listTimetables } from '#services/timetable_directory'
import TimetableManager from '#services/timetable_manager'
import { idValidator } from '#validators/id'
import { newTimetableValidator, timetableChangeValidator } from '#validators/timetables'

export default class TimetablesController {
  async index({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    return listTimetables(params.id)
  }

  async create(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(newTimetableValidator)
    return changeTimetable(ctx, async (trx) => {
      const { id } = await new TimetableManager(trx).create(params.id, input)
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(timetableChangeValidator)
    const { id } = params
    const write = async (timetables: TimetableManager) => timetables.change(id, input)
    await this.change(ctx, id, write)
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { id } = params
    await this.change(ctx, id, (timetables) => timetables.remove(id))
    return null
  }

  private change(
    ctx: HttpContext,
    id: string,
    write: (timetables: TimetableManager) => Promise<void>
  ) {
    return changeTimetable(
      ctx,
      async (trx) => {
        await write(new TimetableManager(trx))
        return { id }
      },
      id
    )
  }
}
