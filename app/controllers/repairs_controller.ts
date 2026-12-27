import type { HttpContext } from '@adonisjs/core/http'
import { repairDay, repairDraft } from '#services/solver/repairs'
import { draftRepairValidator } from '#validators/calculations'
import { dayRepairValidator } from '#validators/days'

/**
 * Asks the solver how to repair a week or a draft. Nothing changes: the moves are
 * accepted with the routes that move lessons by hand.
 */
export default class RepairsController {
  async day({ request, signedIn, showsNobody }: HttpContext) {
    const { params, lessonIds, scope } = await request.validateUsing(dayRepairValidator)
    showsNobody()
    return repairDay({ day: params.day, lessonIds, scope }, signedIn.rights)
  }

  async draft({ request, showsNobody }: HttpContext) {
    const { params, scope } = await request.validateUsing(draftRepairValidator)
    showsNobody()
    return repairDraft(params.id, scope)
  }
}
