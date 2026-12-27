import type { HttpContext } from '@adonisjs/core/http'
import { checkDraft } from '#services/solver/draft_check'
import { solverChecksValidator } from '#validators/calculations'

/**
 * What the solver says about a draft. Only identifiers leave, in both ways.
 */
export default class SolverController {
  async check({ request, showsNobody }: HttpContext) {
    const { params, keeps = 'locked' } = await request.validateUsing(solverChecksValidator)
    showsNobody()
    return checkDraft(params.id, keeps)
  }
}
