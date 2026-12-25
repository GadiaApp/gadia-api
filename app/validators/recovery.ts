import vine from '@vinejs/vine'
import { MAIL_ADDRESS } from '#services/mail_settings'

export const recoveryEmailValidator = vine.create({
  address: vine.string().trim().email().maxLength(254).regex(MAIL_ADDRESS),
})

export const emailCodeValidator = vine.create({ code: vine.string().maxLength(100) })
