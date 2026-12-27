import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { removeAgreement } from '#services/conflict_agreements'
import { acceptConflicts, checkPublication, publish } from '#services/publication'
import { changeTimetable } from '#services/timetable_change'
import { idValidator } from '#validators/id'
import { agreementsValidator, publicationValidator } from '#validators/timetables'

/**
 * From a draft to the real lessons
 */
export default class PublicationsController {
  async check({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    return checkPublication(params.id, db.connection())
  }

  async publish(ctx: HttpContext) {
    const {
      params,
      digest,
      isUrgent = false,
    } = await ctx.request.validateUsing(publicationValidator)
    const { id } = params
    await changeTimetable(
      ctx,
      async (trx) => {
        await publish(id, { digest, isUrgent, authorId: ctx.signedIn.account.personId }, trx)
        return { id }
      },
      id
    )
    return null
  }

  async accept(ctx: HttpContext) {
    const { params, conflicts } = await ctx.request.validateUsing(agreementsValidator)
    const { id } = params
    await changeTimetable(
      ctx,
      async (trx) => {
        await acceptConflicts(id, conflicts, ctx.signedIn.account.personId, trx)
        return { id }
      },
      id
    )
    return null
  }

  async withdraw(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeTimetable(ctx, async (trx) => ({ id: await removeAgreement(params.id, trx) }))
    return null
  }
}
