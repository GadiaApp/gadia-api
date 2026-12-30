import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { Grant } from '#contracts/rights'
import { chooseRoom, readRoomChoice } from '#services/day_changes/room_choices'
import { changeStructure } from '#services/structure_change'
import { roomChoiceValidator } from '#validators/days'
import { idValidator } from '#validators/id'

/**
 * The room that teachers choose themselves, when the timetable only gives a type of room
 */
export default class RoomChoicesController {
  async show({ request, signedIn, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    return readRoomChoice(params.id, signedIn.rights, db.connection())
  }

  async update(ctx: HttpContext) {
    const { params, ...choice } = await ctx.request.validateUsing(roomChoiceValidator)
    const { id } = params
    let used: Grant[] = []
    const { result } = await changeStructure(
      ctx,
      async (trx) => {
        const done = await chooseRoom({ id, ...choice }, ctx.signedIn.rights, trx)
        used = done.grants
        for (const otherId of done.changed)
          if (otherId !== id) await ctx.changed(trx, { kind: 'lesson', id: otherId }, used)
        return { id, result: done.result }
      },
      undefined,
      { action: 'lesson.room', kind: 'lesson', id, grants: () => used }
    )
    return result
  }
}
