import vine from '@vinejs/vine'
import { line } from '#validators/people'

export const schoolValidator = vine.create({
  name: line(100),
  contactPhone: line(30).nullable().optional(),
  contactHours: line(200).nullable().optional(),
})
