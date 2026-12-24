import vine from '@vinejs/vine'

export const rightSettingValidator = vine.create({
  params: vine.object({ key: vine.string().maxLength(100) }),
  isEnabled: vine.boolean({ strict: true }),
})
