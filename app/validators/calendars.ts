import vine from '@vinejs/vine'

export const calendarValidator = vine.create({
  kind: vine.enum(['teacher', 'pupil'] as const),
  personId: vine.string().uuid().toLowerCase(),
})
