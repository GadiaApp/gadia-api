import { randomUUID } from 'node:crypto'
import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import type { Rights } from '#services/rights_service'
import { readSource } from '#services/request_source'
import LessonChanges from '#services/day_changes/lesson_changes'
import LessonExtras from '#services/day_changes/lesson_extras'
import type LessonWriter from '#services/day_changes/lesson_writer'
import { changeStructure } from '#services/structure_change'
import {
  choiceValidator,
  exchangeValidator,
  extraLessonValidator,
  lessonChoicesValidator,
  lessonHoursValidator,
  lessonRoomsValidator,
  lessonTeachersValidator,
  movesValidator,
  moveValidator,
  substituteValidator,
} from '#validators/days'

type WriterClass<Writer> = new (
  rights: Rights,
  author: Author,
  trx: TransactionClientContract
) => Writer

/**
 * Applies a decision, with a line in the log for each lesson that it changes.
 */
async function apply<Writer extends LessonWriter, Result>(
  ctx: HttpContext,
  Changes: WriterClass<Writer>,
  id: string,
  decide: (changes: Writer) => Promise<Result>
): Promise<Result> {
  const { rights, account } = ctx.signedIn
  const author = { actorId: account.personId, source: readSource(ctx) }
  let writer: Writer
  const { result } = await changeStructure(
    ctx,
    async (trx) => {
      writer = new Changes(rights, author, trx)
      const decided = await decide(writer)
      for (const otherId of writer.changed)
        if (otherId !== id) await ctx.changed(trx, { kind: 'lesson', id: otherId }, writer.used)
      return { id, result: decided }
    },
    undefined,
    { action: 'timetable.change', kind: 'lesson', id, grants: () => writer.used }
  )
  return result
}

/**
 * Decisions about the real lessons
 */
export default class DayChangesController {
  async substitute(ctx: HttpContext) {
    const { params, version, isUrgent, teacherId, absentId, until } =
      await ctx.request.validateUsing(substituteValidator)
    const choice = { id: params.id, version, isUrgent }
    return apply(ctx, LessonChanges, params.id, (changes) =>
      changes.substitute(choice, teacherId, absentId, until)
    )
  }

  async changeTeachers(ctx: HttpContext) {
    const { params, version, isUrgent, teacherIds, until } =
      await ctx.request.validateUsing(lessonTeachersValidator)
    const choice = { id: params.id, version, isUrgent }
    return apply(ctx, LessonChanges, params.id, (changes) =>
      changes.changeTeachers(choice, teacherIds, until)
    )
  }

  async cancel(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(choiceValidator)
    const choice = { id: params.id, ...values }
    return apply(ctx, LessonChanges, params.id, (changes) => changes.cancel(choice))
  }

  /**
   * Cancels what somebody has chosen in the list of a day.
   */
  async cancelAll(ctx: HttpContext) {
    const { isUrgent, lessons } = await ctx.request.validateUsing(lessonChoicesValidator)
    const choices = lessons.map((one) => ({ ...one, isUrgent }))
    return apply(ctx, LessonChanges, lessons[0].id, (changes) => changes.cancelAll(choices))
  }

  async restoreAll(ctx: HttpContext) {
    const { isUrgent, lessons } = await ctx.request.validateUsing(lessonChoicesValidator)
    const choices = lessons.map((one) => ({ ...one, isUrgent }))
    return apply(ctx, LessonChanges, lessons[0].id, (changes) => changes.restoreAll(choices))
  }

  async move(ctx: HttpContext) {
    const { params, version, isUrgent, ...place } = await ctx.request.validateUsing(moveValidator)
    const choice = { id: params.id, version, isUrgent }
    return apply(ctx, LessonChanges, params.id, (changes) => changes.move(choice, place))
  }

  async changeHours(ctx: HttpContext) {
    const { params, version, isUrgent, ...hours } =
      await ctx.request.validateUsing(lessonHoursValidator)
    const choice = { id: params.id, version, isUrgent }
    return apply(ctx, LessonChanges, params.id, (changes) => changes.changeHours(choice, hours))
  }

  /**
   * Accepts a repair, or any other list of moves.
   */
  async moveAll(ctx: HttpContext) {
    const { isUrgent, moves } = await ctx.request.validateUsing(movesValidator)
    const chosen = moves.map(({ id, version, ...place }) => ({
      choice: { id, version, isUrgent },
      place,
    }))
    await apply(ctx, LessonChanges, moves[0].id, (changes) => changes.moveAll(chosen))
    return null
  }

  async changeRooms(ctx: HttpContext) {
    const {
      params,
      version,
      isUrgent,
      roomIds,
      isPending = false,
      until,
    } = await ctx.request.validateUsing(lessonRoomsValidator)
    const choice = { id: params.id, version, isUrgent }
    return apply(ctx, LessonChanges, params.id, (changes) =>
      changes.changeRooms(choice, { roomIds, isPending }, until)
    )
  }

  async exchange(ctx: HttpContext) {
    const { params, other, ...values } = await ctx.request.validateUsing(exchangeValidator)
    const { isUrgent } = values
    const choice = { id: params.id, ...values }
    await apply(ctx, LessonChanges, params.id, (changes) =>
      changes.exchange(choice, { ...other, isUrgent })
    )
    return null
  }

  async restore(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(choiceValidator)
    const choice = { id: params.id, ...values }
    return apply(ctx, LessonChanges, params.id, (changes) => changes.restore(choice))
  }

  /**
   * Adds a lesson that no timetable has.
   */
  async add(ctx: HttpContext) {
    const { isUrgent, replaced, ...lesson } = await ctx.request.validateUsing(extraLessonValidator)
    const id = randomUUID()
    return apply(ctx, LessonExtras, id, (extras) => extras.add(id, lesson, isUrgent, replaced))
  }

  async join(ctx: HttpContext) {
    const { params, other, ...values } = await ctx.request.validateUsing(exchangeValidator)
    const { isUrgent } = values
    const choice = { id: params.id, ...values }
    await apply(ctx, LessonExtras, params.id, (extras) =>
      extras.join(choice, { ...other, isUrgent })
    )
    return null
  }

  async remove(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(choiceValidator)
    const choice = { id: params.id, ...values }
    return apply(ctx, LessonExtras, params.id, (extras) => extras.remove(choice))
  }
}
