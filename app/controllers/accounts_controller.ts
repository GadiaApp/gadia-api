import type { HttpContext } from '@adonisjs/core/http'
import AccountManager from '#services/account_manager'
import { changePeople, readAuthor } from '#services/managed_change'
import PersonScope from '#services/person_scope'
import { idValidator } from '#validators/id'
import { codesValidator } from '#validators/people'

export default class AccountsController {
  async issueCodes(ctx: HttpContext) {
    const input = await ctx.request.validateUsing(codesValidator)
    const personIds = [...new Set(input.personIds)]
    const { rights } = ctx.signedIn
    return changePeople(ctx, async (trx) => {
      const scope = new PersonScope(rights, trx)
      const grants = await scope.forAccounts(personIds)
      const isOne = personIds.length === 1
      const target = isOne
        ? { kind: 'person' as const, id: personIds[0] }
        : { kind: 'list' as const, id: null }
      await ctx.changed(trx, target, grants)
      const used = await scope.rightsBehind(personIds, grants)
      return new AccountManager(readAuthor(ctx), trx).issueCodes(personIds, rights.day, used)
    })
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
