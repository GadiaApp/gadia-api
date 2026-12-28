import vine from '@vinejs/vine'
import { day, isWithinYear } from '#validators/day'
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

export const absenceExportValidator = vine.create({
  from: day(),
  to: day().use(isWithinYear('from')),
})
