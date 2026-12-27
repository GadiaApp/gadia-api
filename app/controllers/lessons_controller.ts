import type { HttpContext } from '@adonisjs/core/http'
import LessonManager from '#services/lesson_manager'
import { changeTimetable } from '#services/timetable_change'
import { readLessons } from '#services/timetable_directory'
import { idValidator } from '#validators/id'
import {
  lessonChangeValidator,
  lessonListValidator,
  newLessonsValidator,
} from '#validators/timetables'

export default class LessonsController {
  /**
   * A draft names no pupil: reading it leaves no line in the log.
   */
  async index({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    return readLessons(params.id)
  }

  async create(ctx: HttpContext) {
    const { params, courseIds, lessons, isReplacing } =
      await ctx.request.validateUsing(newLessonsValidator)
    const { added } = await changeTimetable(
      ctx,
      async (trx) => ({
        id: params.id,
        added: await new LessonManager(trx).split(params.id, courseIds, lessons, isReplacing),
      }),
      params.id
    )
    return { added }
  }

  async update(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(lessonChangeValidator)
    const { isUnplaced } = await changeTimetable(ctx, async (trx) => {
      const changed = await new LessonManager(trx).change(params.id, input)
      return { id: changed.timetableId, isUnplaced: changed.isUnplaced }
    })
    return { isUnplaced }
  }

  async remove(ctx: HttpContext) {
    const { params, ids } = await ctx.request.validateUsing(lessonListValidator)
    await changeTimetable(
      ctx,
      async (trx) => {
        await new LessonManager(trx).remove(params.id, ids)
        return { id: params.id }
      },
      params.id
    )
    return null
  }
}
