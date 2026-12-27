import type { HttpContext } from '@adonisjs/core/http'
import { checkDraft } from '#services/solver/draft_check'
import { idValidator } from '#validators/id'

/**
 * What the solver says about a draft. Only identifiers leave, in both ways.
 */
export default class SolverController {
  async check({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    return checkDraft(params.id)
  }
}
