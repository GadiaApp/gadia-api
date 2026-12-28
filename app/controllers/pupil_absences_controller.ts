import type { HttpContext } from '@adonisjs/core/http'
import { decideAbsences } from '#services/absences/decide'
import { changeStructure } from '#services/structure_change'
import { absenceDecisionValidator } from '#validators/absences'

/**
 * Absences of the pupils. Those of the teachers have their own controller.
 */
export default class PupilAbsencesController {
  /**
   * Leaves one line in the log for each pupil
   */
  async decide(ctx: HttpContext) {
    const { absences, ...decision } = await ctx.request.validateUsing(absenceDecisionValidator)
    let used: Awaited<ReturnType<typeof decideAbsences>>
    await changeStructure(
      ctx,
      async (trx) => {
        used = await decideAbsences(absences, decision, ctx.signedIn.rights, trx)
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
    return null
  }
}
