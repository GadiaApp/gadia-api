import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { AbsenceNotFound } from '#exceptions/day_exceptions'
import { OwnFamily } from '#exceptions/management_exceptions'
import { decideAbsences } from '#services/absences/decide'
import { openSeen } from '#services/absences/seen_absences'
import { previewNotices, warnFamilies } from '#services/absences/warn_families'
import { readAbsencesToHandle } from '#services/attendance/to_handle'
import { changeStructure } from '#services/structure_change'
import {
  absenceDecisionValidator,
  noticePreviewValidator,
  noticeValidator,
} from '#validators/absences'

/**
 * Absences of the pupils. Those of the teachers have their own controller.
 */
export default class PupilAbsencesController {
  /**
   * What the families have explained, whatever the day
   */
  async toHandle({ signedIn, accessed }: HttpContext) {
    const { content, grants } = await readAbsencesToHandle(signedIn.rights, db.connection())
    accessed({ kind: 'list', id: null }, grants)
    return content
  }

  async decide(ctx: HttpContext) {
    const { absences, ...decision } = await ctx.request.validateUsing(absenceDecisionValidator)
    await this.change(ctx, (trx) => decideAbsences(absences, decision, ctx.signedIn.rights, trx))
    return null
  }

  /**
   * Names those who would be warned, and changes nothing
   */
  async previewNotices({ request, signedIn, accessed }: HttpContext) {
    const { absences } = await request.validateUsing(noticePreviewValidator)
    const list = { kind: 'list', id: null } as const
    const { shown, used } = await db
      .transaction(async (trx) => {
        const opened = await openSeen(absences, signedIn.rights, trx)
        return { shown: await previewNotices(opened.rows, trx), used: opened.used }
      })
      .catch((error: unknown) => {
        if (error instanceof OwnFamily) accessed({ kind: 'pupil', id: error.personId }, [])
        if (error instanceof AbsenceNotFound) accessed(list, [])
        throw error
      })
    accessed(list, [...new Set(used.values())])
    return shown
  }

  async warn(ctx: HttpContext) {
    const { absences, recipients } = await ctx.request.validateUsing(noticeValidator)
    const { rights } = ctx.signedIn
    await this.change(ctx, async (trx) => {
      const { rows, used } = await openSeen(absences, rights, trx)
      await warnFamilies(rows, recipients, rights.personId, trx)
      return used
    })
    return null
  }

  /**
   * Leaves one line in the log for each pupil
   */
  private async change(
    ctx: HttpContext,
    write: (trx: TransactionClientContract) => Promise<Map<string, Grant>>
  ) {
    let used: Map<string, Grant>
    await changeStructure(
      ctx,
      async (trx) => {
        used = await write(trx)
        const [first, ...others] = used.keys()
        for (const id of others) await ctx.changed(trx, { kind: 'pupil', id }, [used.get(id)!])
        return { id: first }
      },
      undefined,
      {
        action: 'attendance.handle',
        kind: 'pupil',
        grants: () => [...used.values()].slice(0, 1),
      }
    )
  }
}
