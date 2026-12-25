import vine from '@vinejs/vine'
import { MAIL_ADDRESS } from '#services/mail_settings'

export const recoveryEmailValidator = vine.create({
  address: vine.string().trim().email().maxLength(254).regex(MAIL_ADDRESS),
})

export const forgottenPasswordValidator = vine.create({ login: vine.string().maxLength(200) })

export const passwordLinkValidator = vine.create({ token: vine.string().maxLength(200) })

export const passwordResetValidator = vine.create({
  token: vine.string().maxLength(200),
  password: vine.string().maxLength(1000),
  isShared: vine.boolean({ strict: true }).optional(),
})

export const emailCodeValidator = vine.create({ code: vine.string().maxLength(100) })
