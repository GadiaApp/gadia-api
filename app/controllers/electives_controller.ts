import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { readAuthor } from '#services/managed_change'
import { changeStructure } from '#services/structure_change'
import {
  addGroup,
  applyPlan,
  askElectives,
  keepPlan,
  listPlaces,
  movePupil,
  readElectives,
  removeGroup,
  removePlan,
  startByHand,
  writeSetting,
} from '#services/year_plan/electives'
import { idValidator } from '#validators/id'
import {
  electiveSettingValidator,
  levelValidator,
  planApplyValidator,
  planGroupRemovalValidator,
  planGroupValidator,
  planPlacesValidator,
  proposalValidator,
  pupilMoveValidator,
} from '#validators/year_plan'

/**
 * Groups of the subjects that the pupils of a level chose. Somebody always reads them before
 * they become real.
 */
export default class ElectivesController {
  async show({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(levelValidator)
    accessed({ kind: 'list', id: null }, rights.of('class.manage'))
    return readElectives(params.id, params.levelId, rights)
  }

  async update(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(electiveSettingValidator)
    await this.change(ctx, (trx) => writeSetting(params.id, params.levelId, input, trx))
    return null
  }

  async propose(ctx: HttpContext) {
    const { params, isByHand } = await ctx.request.validateUsing(proposalValidator)
    const make = isByHand ? startByHand : askElectives
    const content = await make(params.id, params.levelId)
    const authorId = ctx.signedIn.account.personId
    const { id } = await this.change(ctx, (trx) =>
      keepPlan(params.id, params.levelId, authorId, content, trx)
    )
    return { id }
  }

  async places({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params, pupilId } = await request.validateUsing(planPlacesValidator)
    accessed({ kind: 'pupil', id: pupilId }, rights.of('class.manage'))
    return listPlaces(params.id, pupilId)
  }

  async addGroup(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(planGroupValidator)
    await this.change(ctx, (trx) => addGroup(params.id, input, trx))
    return null
  }

  async removeGroup(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(planGroupRemovalValidator)
    await this.change(ctx, (trx) => removeGroup(params.id, input, trx))
    return null
  }

  async move(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(pupilMoveValidator)
    await this.change(ctx, (trx) => movePupil(params.id, input, trx))
    return null
  }

  async apply(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(planApplyValidator)
    const actor = { rights: ctx.signedIn.rights, author: readAuthor(ctx) }
    await this.change(ctx, (trx) =>
      applyPlan(params.id, input, actor, trx, (target, grants) => ctx.changed(trx, target, grants))
    )
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await this.change(ctx, (trx) => removePlan(params.id, trx))
    return null
  }

  private async change<Result extends { id: string | null }>(
    ctx: HttpContext,
    write: (trx: TransactionClientContract) => Promise<Result>
  ) {
    return changeStructure(ctx, write, undefined, { action: 'class.manage', kind: 'structure' })
  }
}
