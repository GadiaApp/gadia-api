import vine from '@vinejs/vine'

export const townSearchValidator = vine.create({
  search: vine.string().trim().minLength(2).maxLength(80),
})

export const weatherValidator = vine.create({
  townCode: vine
    .string()
    .trim()
    .regex(/^(\d{5}|2[AB]\d{3})$/)
    .nullable(),
})
