import type { HttpContext } from '@adonisjs/core/http'
import { limitFailures } from '#services/address_limit'
import { readBrowser } from '#services/browser_cookies'
import { completeSignIn } from '#services/complete_sign_in'
import { isDeviceUnknown } from '#services/personal_devices'
import SecondStepService from '#services/second_step_service'
import { describeSession } from '#services/signed_in_account'
import { secondStepValidator } from '#validators/sign_in'

export default class SecondStepController {
  /**
   * Accepts a code of the application or a backup code. A session that does not
   * wait for one stays as it is.
   */
  async enter(ctx: HttpContext) {
    const { code } = await ctx.request.validateUsing(secondStepValidator)
    const { account, session, step, rights } = ctx.signedIn
    const browser = readBrowser(ctx, session.isShared)
    if (step !== 'code') {
      const asksDevice = await isDeviceUnknown(session, browser.device)
      return describeSession(account, rights, step, { asksDevice, isShared: session.isShared })
    }

    const source = { address: ctx.request.ip(), login: account.login, device: browser.device }
    const opened = await limitFailures(source, () =>
      new SecondStepService().finish(account, session, code, browser)
    )
    return completeSignIn(ctx, opened)
  }
}
