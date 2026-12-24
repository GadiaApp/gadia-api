import vine from '@vinejs/vine'
import { line } from '#validators/people'

export const schoolValidator = vine.create({ name: line(100) })
