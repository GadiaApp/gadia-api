import vine from '@vinejs/vine'

const id = () => vine.string().uuid().toLowerCase()

export const offerValidator = vine.create({
  params: vine.object({ id: id() }),
  version: vine.number().withoutDecimals().positive(),
  isUrgent: vine.boolean(),
  absentId: id().nullable(),
  teacherIds: vine.array(id()).minLength(1).maxLength(50).distinct(),
})

export const offerSettingValidator = vine.create({ isOn: vine.boolean({ strict: true }) })
