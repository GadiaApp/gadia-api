import type { HttpContext } from '@adonisjs/core/http'
import { StructureNotFound, YearOver } from '#exceptions/structure_exceptions'
import SchoolYear from '#models/school_year'
import AccountManager from '#services/account_manager'
import { dayWithin } from '#services/calendar'
import { changePeople, readAuthor } from '#services/managed_change'
import PersonScope from '#services/person_scope'
import { stateOf } from '#services/school_calendar'
import { idValidator } from '#validators/id'
import { accountLinkValidator, codesValidator } from '#validators/people'

export default class AccountsController {
  async issueCodes(ctx: HttpContext) {
    const input = await ctx.request.validateUsing(codesValidator)
    const personIds = [...new Set(input.personIds)]
    const { rights } = ctx.signedIn
    const day = input.yearId ? await this.dayOf(input.yearId, rights.day) : rights.day
    return changePeople(ctx, async (trx) => {
      const scope = new PersonScope(rights, trx)
      const grants = await scope.forAccounts(personIds)
      const isOne = personIds.length === 1
      const target = isOne
        ? { kind: 'person' as const, id: personIds[0] }
        : { kind: 'list' as const, id: null }
      await ctx.changed(trx, target, grants)
      const used = await scope.rightsBehind(personIds, grants)
      return new AccountManager(readAuthor(ctx), trx).issueCodes(personIds, day, used)
    })
  }

  /**
   * A year that is over is refused: it would name the classes of children whose
   * link has ended.
   */
  private async dayOf(yearId: string, today: string) {
    const year = await SchoolYear.find(yearId)
    if (!year) throw new StructureNotFound()
    if (stateOf(year, today) === 'over') throw new YearOver()
    return dayWithin(year, today)
  }

  async disable(ctx: HttpContext) {
    await this.change(ctx, (manager, id) => manager.disable(id, ctx.signedIn.rights.day))
    return null
  }

  async enable(ctx: HttpContext) {
    await this.change(ctx, (manager, id) => manager.enable(id))
    return null
  }

  async removeSecondStep(ctx: HttpContext) {
    await this.change(ctx, (manager, id) => manager.removeSecondStep(id))
    return null
  }

  async removeLink(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(accountLinkValidator)
    await this.change(ctx, (manager, id) =>
      manager.removeLink(id, params.linkId, ctx.signedIn.rights.day)
    )
    return null
  }

  private async change(
    ctx: HttpContext,
    apply: (manager: AccountManager, personId: string) => Promise<void>
  ) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changePeople(ctx, async (trx) => {
      const grants = await new PersonScope(ctx.signedIn.rights, trx).forAccounts([params.id])
      await ctx.changed(trx, { kind: 'person', id: params.id }, grants)
      await apply(new AccountManager(readAuthor(ctx), trx), params.id)
    })
  }
}
