import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { readAuthor } from '#services/managed_change'
import { readDayOffers } from '#services/offers/day_offers'
import { declineOffer, listOwnOffers, takeOffer } from '#services/offers/offer_answers'
import { switchOffers } from '#services/offers/offer_settings'
import OfferWriter from '#services/offers/offer_writer'
import { areOffersOn } from '#services/offers/standing_offers'
import { changeStructure } from '#services/structure_change'
import { choiceValidator, dayValidator } from '#validators/days'
import { idValidator } from '#validators/id'
import { offerSettingValidator, offerValidator } from '#validators/offers'

const SETTING = { kind: 'setting', id: null } as const

/**
 * Lessons that the school offers to several teachers: the first one who accepts has it
 */
export default class SubstitutionOffersController {
  async day({ request, signedIn, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(dayValidator)
    showsNobody()
    return readDayOffers(params.day, signedIn.rights, db.connection())
  }

  async create(ctx: HttpContext) {
    const { params, version, isUrgent, absentId, teacherIds } =
      await ctx.request.validateUsing(offerValidator)
    const choice = { id: params.id, version, isUrgent }
    return this.write(ctx, params.id, (writer) => writer.offer(choice, absentId, teacherIds))
  }

  async withdraw(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(choiceValidator)
    return this.write(ctx, params.id, (writer) => writer.withdraw({ id: params.id, ...values }))
  }

  async mine({ signedIn, showsNobody }: HttpContext) {
    showsNobody()
    return { offers: await listOwnOffers(signedIn.account.personId) }
  }

  async take(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { rights } = ctx.signedIn
    await changeStructure(
      ctx,
      async (trx) => ({ id: await takeOffer(params.id, rights, readAuthor(ctx), trx) }),
      undefined,
      { action: 'lesson.take', kind: 'lesson' }
    )
    return null
  }

  async decline({ request, signedIn, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    await declineOffer(params.id, signedIn.rights)
    return null
  }

  async showSetting({ showsNobody }: HttpContext) {
    showsNobody()
    return { isOn: await areOffersOn() }
  }

  async changeSetting(ctx: HttpContext) {
    const { isOn } = await ctx.request.validateUsing(offerSettingValidator)
    await db.transaction(async (trx: TransactionClientContract) => {
      await ctx.changed(trx, SETTING, ctx.signedIn.rights.of('school.update'))
      await switchOffers(isOn, readAuthor(ctx), trx)
    })
    return null
  }

  private async write(ctx: HttpContext, id: string, act: (writer: OfferWriter) => Promise<void>) {
    let writer: OfferWriter
    await changeStructure(
      ctx,
      async (trx) => {
        writer = new OfferWriter(ctx.signedIn.rights, readAuthor(ctx), trx)
        await act(writer)
        return { id }
      },
      undefined,
      { action: 'timetable.change', kind: 'lesson', id, grants: () => writer.used }
    )
    return null
  }
}
