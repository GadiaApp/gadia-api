import type { HttpContext } from '@adonisjs/core/http'
import { RightMissing } from '#exceptions/rights_exceptions'
import DelegationService from '#services/delegation_service'
import LoanDirectory from '#services/loan_directory'
import { isWorkRole } from '#contracts/rights'
import { readSource } from '#services/request_source'
import { colleagueSearchValidator, loanValidator } from '#validators/delegations'
import { idValidator } from '#validators/id'

export default class DelegationsController {
  /**
   * Tells nothing of work to somebody who only came in as a parent
   */
  async index({ signedIn }: HttpContext) {
    const { roles, closedRoles } = signedIn.rights
    const isWorkClosed = closedRoles.some(isWorkRole) && !roles.some(isWorkRole)
    if (isWorkClosed) return { lendable: [], given: [], received: [] }
    return new LoanDirectory(signedIn.rights).list()
  }

  async colleagues({ request, signedIn }: HttpContext) {
    const { search } = await request.validateUsing(colleagueSearchValidator)
    if (!signedIn.rights.roles.some(isWorkRole)) throw new RightMissing()
    return new LoanDirectory(signedIn.rights).colleagues(search)
  }

  async lend(ctx: HttpContext) {
    const loan = await ctx.request.validateUsing(loanValidator)
    const { personId: lenderId, day, entry } = ctx.signedIn.rights
    const lender = { lenderId, entry, source: readSource(ctx) }
    const service = new DelegationService()
    const { id } = await service.lendFrom(day, { ...loan, ...lender })
    return { id }
  }

  async revoke(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await new DelegationService().revoke(params.id, ctx.signedIn.rights.personId, readSource(ctx))
    return null
  }
}
