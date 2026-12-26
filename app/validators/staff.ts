import vine from '@vinejs/vine'
import { day } from '#validators/day'
import { line, newPerson, personId } from '#validators/people'

/**
 * Either "personId" or "person". Without levels, the role covers the school.
 */
export const newRoleValidator = vine.create({
  personId: personId().optional(),
  person: newPerson().optional(),
  role: vine.enum(['supervisor', 'school_life', 'management', 'admin'] as const),
  levelIds: vine.array(vine.string().uuid().toLowerCase()).distinct().maxLength(50).optional(),
  from: day(),
  until: day().optional(),
})

/**
 * Without a last day, the role stops at once.
 */
export const endOfRoleValidator = vine.create({
  params: vine.object({ id: vine.string().uuid().toLowerCase() }),
  on: day().optional(),
})

/**
 * Typed on the server: the same names as in the screens are accepted.
 */
export const newAdminValidator = vine.create({ firstName: line(100), lastName: line(100) })
