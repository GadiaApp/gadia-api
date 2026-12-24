import vine from '@vinejs/vine'

/**
 * Identifier in the address of a route. PostgreSQL writes them in lowercase.
 */
export const idValidator = vine.create({
  params: vine.object({ id: vine.string().uuid().toLowerCase() }),
})
