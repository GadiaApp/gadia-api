import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { RightMissing } from '#exceptions/rights_exceptions'
import { readAuthor } from '#services/managed_change'
import { changeStructure } from '#services/structure_change'
import {
  applyClassPlan,
  askClasses,
  keepClassPlan,
  movePlannedPupil,
  readClasses,
  removeClassPlan,
  startClassesByHand,
  writeClassSetting,
} from '#services/year_plan/classes'
import { idValidator } from '#validators/id'
import {
  classMoveValidator,
  classPlanValidator,
  classSettingValidator,
  levelValidator,
  proposalValidator,
} from '#validators/year_plan'

/**
 * A proposal shows what the school wants for some pupils, and where those with sanctions go.
 * Somebody who only borrows the management of the classes sees none of it.
 */
function requirePreparation({ signedIn: { rights } }: HttpContext) {
  if (!rights.can('placement.prepare') || !rights.can('record.handle')) throw new RightMissing()
}

/**
 * Classes of a level of the year to come. Somebody always reads them before they become real.
 */
export default class ClassesController {
  async show(ctx: HttpContext) {
    requirePreparation(ctx)
    const { request, signedIn, accessed } = ctx
    const { rights } = signedIn
    const { params } = await request.validateUsing(levelValidator)
    accessed({ kind: 'list', id: null }, rights.of('class.manage'))
    return readClasses(params.id, params.levelId, rights)
  }

  async update(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(classSettingValidator)
    await this.change(ctx, (trx) => writeClassSetting(params.id, params.levelId, input, trx))
    return null
  }

  async propose(ctx: HttpContext) {
    requirePreparation(ctx)
    const { params, isByHand } = await ctx.request.validateUsing(proposalValidator)
    const { rights, account } = ctx.signedIn
    const make = isByHand ? startClassesByHand : askClasses
    const content = await make(params.id, params.levelId, rights)
    const { id } = await this.change(ctx, (trx) =>
      keepClassPlan(params.id, params.levelId, account.personId, content, trx)
    )
    return { id }
  }

  async move(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(classMoveValidator)
    await this.change(ctx, (trx) => movePlannedPupil(params.id, input, trx))
    return null
  }

  async apply(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(classPlanValidator)
    const actor = { rights: ctx.signedIn.rights, author: readAuthor(ctx) }
    await this.change(ctx, (trx) =>
      applyClassPlan(params.id, input, actor, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
    )
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await this.change(ctx, (trx) => removeClassPlan(params.id, trx))
    return null
  }

  private async change<Result extends { id: string | null }>(
    ctx: HttpContext,
    write: (trx: TransactionClientContract) => Promise<Result>
  ) {
    requirePreparation(ctx)
    return changeStructure(ctx, write, undefined, { action: 'class.manage', kind: 'structure' })
  }
}
