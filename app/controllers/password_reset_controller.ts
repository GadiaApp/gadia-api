import type { HttpContext } from '@adonisjs/core/http'
import { limitLinks } from '#services/address_limit'
import { readBrowser } from '#services/browser_cookies'
import { completeSignIn } from '#services/complete_sign_in'
import PasswordReset from '#services/password_reset'
import { forgottenPasswordValidator, passwordResetValidator } from '#validators/recovery'

export default class PasswordResetController {
  async ask({ request }: HttpContext) {
    const { login } = await request.validateUsing(forgottenPasswordValidator)
    await limitLinks(request.ip())
    await new PasswordReset().ask(login)
    return null
  }

  async reset(ctx: HttpContext) {
    const input = await ctx.request.validateUsing(passwordResetValidator)
    const { token, password, isShared = false } = input
    const browser = readBrowser(ctx, isShared)
    const opened = await new PasswordReset().reset({ token, password, ...browser })
    return completeSignIn(ctx, opened)
  }
}
