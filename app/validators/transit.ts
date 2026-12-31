import vine from '@vinejs/vine'

const id = () => vine.string().uuid().toLowerCase()
const search = () => vine.string().trim().minLength(2).maxLength(80)

export const catalogueValidator = vine.create({ search: search() })

export const networkValidator = vine.create({
  resourceId: vine
    .string()
    .trim()
    .regex(/^\d{1,12}$/),
})

export const stationSearchValidator = vine.create({
  params: vine.object({ id: id() }),
  search: search(),
})

export const stationChoiceValidator = vine.create({
  params: vine.object({ id: id() }),
  stationIds: vine.array(id()).maxLength(20).distinct(),
})
