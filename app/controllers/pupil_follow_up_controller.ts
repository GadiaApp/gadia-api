import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import Exemptions from '#services/absences/exemptions'
import { readThresholds } from '#services/attendance/half_day_board'
import { followThreshold } from '#services/attendance/thresholds'
import { changeStructure } from '#services/structure_change'
import {
  exemptionChangeValidator,
  monthValidator,
  newExemptionValidator,
  thresholdValidator,
} from '#validators/absences'
import { idValidator } from '#validators/id'

interface Changed {
  id?: string
  pupilId: string
  grant: Grant
}

/**
 * What the school life follows of a pupil beside the absences: the subjects that they are
 * exempted from, and the thresholds that they have reached
 */
export default class PupilFollowUpController {
  async thresholds({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(monthValidator)
    const { content, grants } = await readThresholds(params.month, signedIn.rights, db.connection())
    accessed({ kind: 'list', id: null }, grants)
    return content
  }

  async handleThreshold(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(thresholdValidator)
    const { rights } = ctx.signedIn
    await this.change(ctx, values.pupilId, (trx) =>
      followThreshold(params.month, values, rights, trx)
    )
    return null
  }

  async exempt(ctx: HttpContext) {
    const { pupilId, subjectId, ...period } = await ctx.request.validateUsing(newExemptionValidator)
    const { id } = await this.change(ctx, pupilId, (trx) =>
      new Exemptions(ctx.signedIn.rights, trx).add(pupilId, subjectId, period)
    )
    return { id: id! }
  }

  async changeExemption(ctx: HttpContext) {
    const { params, ...period } = await ctx.request.validateUsing(exemptionChangeValidator)
    await this.change(ctx, null, (trx) =>
      new Exemptions(ctx.signedIn.rights, trx).change(params.id, period)
    )
    return null
  }

  async removeExemption(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await this.change(ctx, null, (trx) =>
      new Exemptions(ctx.signedIn.rights, trx).remove(params.id)
    )
    return null
  }

  /**
   * Writes with a line in the log about the pupil
   */
  private async change(
    ctx: HttpContext,
    pupilId: string | null,
    write: (trx: TransactionClientContract) => Promise<Changed>
  ) {
    const used: Grant[] = []
    let changed: Changed | undefined
    await changeStructure(
      ctx,
      async (trx) => {
        changed = await write(trx)
        used.push(changed.grant)
        return { id: changed.pupilId }
      },
      undefined,
      {
        ...{ action: 'attendance.handle', kind: 'pupil' },
        id: pupilId ?? undefined,
        grants: () => used,
      }
    )
    return changed!
  }
}
