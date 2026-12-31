import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { Grant } from '#contracts/rights'
import SupportPlans, { listAdjustments, listPlans } from '#services/pupil_record/support_plans'
import { changeStructure } from '#services/structure_change'
import { newPlanValidator, planChangeValidator, versionValidator } from '#validators/pupil_record'

const LIST = { kind: 'list', id: null } as const

/**
 * What the school adapts for some pupils
 */
export default class SupportPlansController {
  async index({ signedIn, accessed }: HttpContext) {
    const { content, grants } = await listPlans(signedIn.rights, db.connection())
    accessed(LIST, grants)
    return content
  }

  async adjustments({ signedIn, accessed }: HttpContext) {
    const { content, grants } = await listAdjustments(signedIn.rights, db.connection())
    accessed(LIST, grants)
    return content
  }

  async create(ctx: HttpContext) {
    const { pupilId, ...values } = await ctx.request.validateUsing(newPlanValidator)
    return this.change(ctx, pupilId, (plans) => plans.add(pupilId, values))
  }

  async update(ctx: HttpContext) {
    const { params, version, ...values } = await ctx.request.validateUsing(planChangeValidator)
    await this.change(ctx, null, (plans) => plans.change(params.id, version, values))
    return null
  }

  async remove(ctx: HttpContext) {
    const { params, version } = await ctx.request.validateUsing(versionValidator)
    await this.change(ctx, null, (plans) => plans.remove(params.id, version))
    return null
  }

  private async change(
    ctx: HttpContext,
    pupilId: string | null,
    write: (plans: SupportPlans) => Promise<{ id: string; pupilId: string; grants: Grant[] }>
  ) {
    let used: Grant[] = []
    let id = ''
    await changeStructure(
      ctx,
      async (trx) => {
        const done = await write(new SupportPlans(ctx.signedIn.rights, trx))
        used = done.grants
        id = done.id
        return { id: done.pupilId }
      },
      undefined,
      {
        ...{ action: 'support.manage', kind: 'pupil', id: pupilId ?? undefined },
        grants: () => used,
      }
    )
    return { id }
  }
}
