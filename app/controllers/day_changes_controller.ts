import type { HttpContext } from '@adonisjs/core/http'
import type { Grant } from '#contracts/rights'
import { readSource } from '#services/request_source'
import LessonChanges from '#services/day_changes/lesson_changes'
import { changeStructure } from '#services/structure_change'
import {
  choiceValidator,
  exchangeValidator,
  lessonRoomsValidator,
  movesValidator,
  moveValidator,
  substituteValidator,
} from '#validators/days'

/**
 * Applies a decision, with its line in the log, and one more for each other
 * lesson that it changes.
 */
async function apply(
  ctx: HttpContext,
  id: string,
  decide: (changes: LessonChanges) => Promise<void>,
  otherIds: string[] = []
) {
  const { rights, account } = ctx.signedIn
  const author = { actorId: account.personId, source: readSource(ctx) }
  let used: Iterable<Grant> = []
  await changeStructure(
    ctx,
    async (trx) => {
      const changes = new LessonChanges(rights, author, trx)
      await decide(changes)
      used = changes.grants
      for (const otherId of otherIds)
        await ctx.changed(trx, { kind: 'lesson', id: otherId }, [...used])
      return { id }
    },
    undefined,
    { action: 'timetable.change', kind: 'lesson', id, grants: () => used }
  )
  return null
}

/**
 * Decisions about the real lessons
 */
export default class DayChangesController {
  async substitute(ctx: HttpContext) {
    const { params, version, isUrgent, teacherId, absentId } =
      await ctx.request.validateUsing(substituteValidator)
    const choice = { id: params.id, version, isUrgent }
    return apply(ctx, params.id, (changes) => changes.substitute(choice, teacherId, absentId))
  }

  async cancel(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(choiceValidator)
    return apply(ctx, params.id, (changes) => changes.cancel({ id: params.id, ...values }))
  }

  async move(ctx: HttpContext) {
    const { params, version, isUrgent, ...place } = await ctx.request.validateUsing(moveValidator)
    const choice = { id: params.id, version, isUrgent }
    return apply(ctx, params.id, (changes) => changes.move(choice, place))
  }

  /**
   * Accepts a repair, or any other list of moves.
   */
  async moveAll(ctx: HttpContext) {
    const { isUrgent, moves } = await ctx.request.validateUsing(movesValidator)
    const [first, ...others] = moves.map(({ id }) => id)
    return apply(
      ctx,
      first,
      (changes) =>
        changes.moveAll(
          moves.map(({ id, version, ...place }) => ({ choice: { id, version, isUrgent }, place }))
        ),
      others
    )
  }

  async changeRooms(ctx: HttpContext) {
    const { params, roomIds, ...values } = await ctx.request.validateUsing(lessonRoomsValidator)
    const choice = { id: params.id, ...values }
    return apply(ctx, params.id, (changes) => changes.changeRooms(choice, roomIds))
  }

  async exchange(ctx: HttpContext) {
    const { params, other, ...values } = await ctx.request.validateUsing(exchangeValidator)
    const { isUrgent } = values
    const choice = { id: params.id, ...values }
    return apply(ctx, params.id, (changes) => changes.exchange(choice, { ...other, isUrgent }), [
      other.id,
    ])
  }

  async restore(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(choiceValidator)
    return apply(ctx, params.id, (changes) => changes.restore({ id: params.id, ...values }))
  }
}
