import type { HttpContext } from '@adonisjs/core/http'
import ActivationService from '#services/activation_service'
import { limitFailures } from '#services/address_limit'
import { readBrowser } from '#services/browser_cookies'
import { completeSignIn } from '#services/complete_sign_in'
import { activationValidator, codeValidator } from '#validators/sign_in'

export default class ActivationController {
  async check(ctx: HttpContext) {
    const { login, code } = await ctx.request.validateUsing(codeValidator)
    const browser = readBrowser(ctx, false)
    const source = { address: ctx.request.ip(), login, device: browser.device }
    return limitFailures(source, () => new ActivationService().check(login, code, browser))
  }

  async activate(ctx: HttpContext) {
    const input = await ctx.request.validateUsing(activationValidator)
    const { login, code, password, isShared = false } = input
    const browser = readBrowser(ctx, isShared)
    const source = { address: ctx.request.ip(), login, device: browser.device }
    const opened = await limitFailures(source, () =>
      new ActivationService().activate({ login, code, password, ...browser })
    )
    return completeSignIn(ctx, opened)
  }
}
