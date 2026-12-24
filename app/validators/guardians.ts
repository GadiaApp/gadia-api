import vine from '@vinejs/vine'
import { day } from '#validators/day'
import { newPerson, personId } from '#validators/people'

const access = () => vine.enum(['full', 'follow', 'none'] as const)

/**
 * Either "personId" or "person"
 */
export const newGuardianValidator = vine.create({
  params: vine.object({ id: personId() }),
  personId: personId().optional(),
  person: newPerson().optional(),
  access: access(),
  from: day(),
})

export const guardianAccessValidator = vine.create({
  params: vine.object({ id: personId(), guardianId: personId() }),
  access: access(),
  from: day(),
})
