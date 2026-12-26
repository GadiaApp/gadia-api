import vine from '@vinejs/vine'
import { peopleFilters } from '#validators/people'

const isAsked = () => vine.boolean().optional()

export const peopleExportValidator = vine.create({
  ...peopleFilters(),
  contacts: isAsked(),
  nationalNumber: isAsked(),
})

export const pupilExportValidator = vine.create({
  params: vine.object({ id: vine.string().uuid().toLowerCase() }),
  contacts: isAsked(),
  guardians: isAsked(),
  nationalNumber: isAsked(),
})
