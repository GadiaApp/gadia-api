import type { HttpContext } from '@adonisjs/core/http'
import { changePeople } from '#services/managed_change'
import {
  confirmIntentions,
  decideOrientations,
  readOrientations,
  writeRequests,
} from '#services/year_plan/orientations'
import { idValidator } from '#validators/id'
import { confirmationValidator, decisionValidator, requestsValidator } from '#validators/year_plan'

/**
 * What the pupils ask for the next year, stage by stage, and what the school decides
 */
export default class OrientationsController {
  async index({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    accessed({ kind: 'list', id: null }, rights.of('pupil.enrol'))
    return readOrientations(params.id, rights)
  }

  async update(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(requestsValidator)
    return this.write(ctx, params.id, input, writeRequests)
  }

  async confirm(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(confirmationValidator)
    return this.write(ctx, params.id, input, confirmIntentions)
  }

  async decide(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(decisionValidator)
    return this.write(ctx, params.id, input, decideOrientations)
  }

  private async write<Input>(
    ctx: HttpContext,
    yearId: string,
    input: Input,
    apply: (
      yearId: string,
      input: Input,
      rights: HttpContext['signedIn']['rights'],
      trx: Parameters<Parameters<typeof changePeople>[1]>[0],
      log: Parameters<typeof writeRequests>[4]
    ) => Promise<void>
  ) {
    await changePeople(ctx, (trx) =>
      apply(yearId, input, ctx.signedIn.rights, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
    )
    return null
  }
}
