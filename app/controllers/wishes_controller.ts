import type { HttpContext } from '@adonisjs/core/http'
import { changePeople } from '#services/managed_change'
import { addWish, changeWish, readWishes, removeWish } from '#services/year_plan/wishes'
import { idValidator } from '#validators/id'
import { wishValidator } from '#validators/year_plan'

/**
 * Pupils whom the school wants apart or together in the classes of a year
 */
export default class WishesController {
  async index({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    accessed({ kind: 'list', id: null }, rights.of('placement.prepare'))
    return readWishes(params.id, rights)
  }

  async create(ctx: HttpContext) {
    const { params, reason = null, ...wish } = await ctx.request.validateUsing(wishValidator)
    return changePeople(ctx, (trx) =>
      addWish(params.id, { ...wish, reason }, ctx.signedIn.rights, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
    )
  }

  async update(ctx: HttpContext) {
    const { params, reason = null, ...wish } = await ctx.request.validateUsing(wishValidator)
    return changePeople(ctx, (trx) =>
      changeWish(params.id, { ...wish, reason }, ctx.signedIn.rights, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
    )
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changePeople(ctx, (trx) =>
      removeWish(params.id, ctx.signedIn.rights, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
    )
    return null
  }
}
