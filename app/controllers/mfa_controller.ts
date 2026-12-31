import type { HttpContext } from '@adonisjs/core/http'
import ActivationService from '#services/activation_service'
import { readBrowser } from '#services/browser_cookies'
import { readAuthor } from '#services/managed_change'
import MySecondStep from '#services/my_second_step'
import { proofOf } from '#services/recent_proof'
import { readSource } from '#services/request_source'
import SecondStepService from '#services/second_step_service'
import SessionService from '#services/session_service'
import SignInService from '#services/sign_in_service'
import { proofValidator, secondStepValidator } from '#validators/sign_in'

function mine(ctx: HttpContext) {
  const { account, session, rights } = ctx.signedIn
  return new MySecondStep(account, session, rights, readAuthor(ctx))
}

export default class MfaController {
  async show(ctx: HttpContext) {
    return mine(ctx).describe()
  }

  async start(ctx: HttpContext) {
    return mine(ctx).start()
  }

  async confirm(ctx: HttpContext) {
    const { code } = await ctx.request.validateUsing(secondStepValidator)
    const { device } = readBrowser(ctx, ctx.signedIn.session.isShared)
    return mine(ctx).confirm(code, device)
  }

  async renewBackupCodes(ctx: HttpContext) {
    return mine(ctx).renewBackupCodes()
  }

  async remove(ctx: HttpContext) {
    await mine(ctx).remove()
    return null
  }

  /**
   * Expects the code from those who have a second step, the password from the others, and
   * a printed code from those who have neither. The other fields are ignored.
   */
  async prove(ctx: HttpContext) {
    const {
      code = '',
      password = '',
      printedCode = '',
    } = await ctx.request.validateUsing(proofValidator)
    const { account, session } = ctx.signedIn
    const needed = await proofOf(account)
    if (needed === 'code') {
      const browser = readBrowser(ctx, session.isShared)
      await new SecondStepService().check(account, code, browser, 'proof')
    } else if (needed === 'printed_code') {
      await new ActivationService().prove(account, printedCode, readSource(ctx))
    } else {
      await new SignInService().checkPassword(account, password, readSource(ctx))
    }
    await new SessionService().prove(session.id)
    return null
  }
}
