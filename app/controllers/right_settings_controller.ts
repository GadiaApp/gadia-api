import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { isAdjustable } from '#contracts/rights'
import { SettingNotFound } from '#exceptions/rights_exceptions'
import { readAuthor } from '#services/managed_change'
import RightSettings from '#services/right_settings'
import SecurityLog from '#services/security_log'
import { rightSettingValidator } from '#validators/right_settings'

const TARGET = { kind: 'setting', id: null } as const

export default class RightSettingsController {
  async index({ signedIn, accessed }: HttpContext) {
    accessed(TARGET, signedIn.rights.of('rights.adjust'))
    return new RightSettings().list()
  }

  async update(ctx: HttpContext) {
    const { params, isEnabled } = await ctx.request.validateUsing(rightSettingValidator)
    const { key } = params
    if (!isAdjustable(key)) throw new SettingNotFound()

    await db.transaction(async (trx) => {
      await ctx.changed(trx, TARGET, ctx.signedIn.rights.of('rights.adjust'))
      await new RightSettings().set(key, isEnabled, trx)
      const detail = `${key} ${isEnabled ? 'on' : 'off'}`
      const entry = { personId: null, detail, ...readAuthor(ctx) }
      await new SecurityLog().record({ kind: 'setting_changed', ...entry }, trx)
    })
    return null
  }
}
