import type { HttpContext } from '@adonisjs/core/http'
import { readAuthor } from '#services/managed_change'
import RecoveryEmail from '#services/recovery_email'
import { refuseUselessPassword } from '#services/sign_in_methods/password_rule'
import { emailCodeValidator, recoveryEmailValidator } from '#validators/recovery'

const mine = (ctx: HttpContext) => new RecoveryEmail(ctx.signedIn.account, readAuthor(ctx))

export default class RecoveryEmailController {
  async show(ctx: HttpContext) {
    return mine(ctx).describe()
  }

  /**
   * The address only serves to choose another password
   */
  async ask(ctx: HttpContext) {
    const { address } = await ctx.request.validateUsing(recoveryEmailValidator)
    await refuseUselessPassword(ctx.signedIn.account.personId)
    await mine(ctx).ask(address)
    return null
  }

  async confirm(ctx: HttpContext) {
    const { code } = await ctx.request.validateUsing(emailCodeValidator)
    await mine(ctx).confirm(code)
    return null
  }

  async remove(ctx: HttpContext) {
    await mine(ctx).remove()
    return null
  }
}
