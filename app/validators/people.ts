import vine from '@vinejs/vine'

const personId = () => vine.string().uuid().toLowerCase()

export const searchValidator = vine.create({
  search: vine.string().trim().minLength(2).maxLength(100).optional(),
  page: vine.number().withoutDecimals().range([1, 10_000]).optional(),
})

export const codesValidator = vine.create({
  personIds: vine.array(personId()).minLength(1).maxLength(200),
})
