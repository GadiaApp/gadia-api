import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { Action, Grant } from '#contracts/rights'
import { changeStructure } from '#services/structure_change'
import Measures from '#services/pupil_record/measures'
import { listDetentions, listMeasures } from '#services/pupil_record/record_reader'
import {
  decisionValidator,
  detentionDayValidator,
  liftingValidator,
  measureChangeValidator,
  measureListValidator,
  outcomeValidator,
  pronouncementValidator,
  punishmentValidator,
  showValidator,
  versionValidator,
} from '#validators/pupil_record'

/**
 * Punishments and sanctions
 */
export default class MeasuresController {
  async index({ request, signedIn, accessed }: HttpContext) {
    const { view = 'todo' } = await request.validateUsing(measureListValidator)
    const { content, grants } = await listMeasures(view, signedIn.rights, db.connection())
    accessed({ kind: 'list', id: null }, grants)
    return content
  }

  async detentions({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(detentionDayValidator)
    const { content, grants } = await listDetentions(params.day, signedIn.rights, db.connection())
    accessed({ kind: 'list', id: null }, grants)
    return content
  }

  async punish(ctx: HttpContext) {
    const { pupilId, ...given } = await ctx.request.validateUsing(punishmentValidator)
    return this.change(ctx, 'record.write', pupilId, (one) => one.punish(pupilId, given))
  }

  async prepare(ctx: HttpContext) {
    const { pupilId, ...given } = await ctx.request.validateUsing(decisionValidator)
    return this.change(ctx, 'record.handle', pupilId, (one) => one.prepare(pupilId, given))
  }

  async pronounce(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(pronouncementValidator)
    await this.change(ctx, 'sanction.pronounce', null, (one) => one.pronounce(params.id, values))
    return null
  }

  async lift(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(liftingValidator)
    await this.change(ctx, 'sanction.pronounce', null, (one) => one.lift(params.id, values))
    return null
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(measureChangeValidator)
    await this.change(ctx, 'record.write', null, (one) => one.change(params.id, values))
    return null
  }

  async cancel(ctx: HttpContext) {
    const { params, version } = await ctx.request.validateUsing(versionValidator)
    await this.change(ctx, 'record.write', null, (one) => one.cancel(params.id, version))
    return null
  }

  async conclude(ctx: HttpContext) {
    const { params, version, outcome } = await ctx.request.validateUsing(outcomeValidator)
    await this.change(ctx, 'record.write', null, (one) => one.conclude(params.id, version, outcome))
    return null
  }

  async publish(ctx: HttpContext) {
    const { params, version, publication } = await ctx.request.validateUsing(showValidator)
    await this.change(ctx, 'record.handle', null, (one) =>
      one.publish(params.id, version, publication)
    )
    return null
  }

  /**
   * Writes with a line in the log about the pupil
   */
  private async change(
    ctx: HttpContext,
    action: Action,
    pupilId: string | null,
    write: (measures: Measures) => Promise<{ id: string; pupilId: string; grants: Grant[] }>
  ) {
    let used: Grant[] = []
    let id = ''
    await changeStructure(
      ctx,
      async (trx) => {
        const done = await write(new Measures(ctx.signedIn.rights, trx))
        used = done.grants
        id = done.id
        return { id: done.pupilId }
      },
      undefined,
      { action, kind: 'pupil', id: pupilId ?? undefined, grants: () => used }
    )
    return { id }
  }
}
