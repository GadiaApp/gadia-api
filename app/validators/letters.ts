import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import { LETTER_KINDS, type LetterKind } from '#contracts/letters'
import { findUnknownVariables } from '#services/letters/compose'
import { seen } from '#validators/absences'
import { day } from '#validators/day'
import { line, paragraph } from '#validators/people'

const MOST_PUPILS = 200
const MOST_RECIPIENTS = 1000
const MOST_LETTERHEAD_LINES = 6

const id = () => vine.string().uuid().toLowerCase()

/**
 * A word between braces that nothing fills would be printed as it is
 */
const isKnown = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  const kind = field.parent.kind as LetterKind
  if (typeof value !== 'string' || !LETTER_KINDS.includes(kind)) return
  if (findUnknownVariables(value, kind).length > 0)
    field.report('This text names something that the letter does not know', 'variable', field)
})

const isShort = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  if (typeof value === 'string' && value.split('\n').length > MOST_LETTERHEAD_LINES)
    field.report('The letterhead has too many lines', 'lines', field)
})

const template = () => ({
  kind: vine.enum(LETTER_KINDS),
  name: line(100),
  subject: line(150).use(isKnown()),
  body: paragraph(5000).use(isKnown()),
})

export const newLetterTemplateValidator = vine.create(template())

export const letterTemplateValidator = vine.create({
  params: vine.object({ id: id() }),
  ...template(),
})

export const letterheadValidator = vine.create({
  letterhead: paragraph(500).use(isShort()).nullable(),
})

const request = () => ({
  templateId: id(),
  absences: seen(MOST_PUPILS).optional(),
  pupilIds: vine.array(id()).minLength(1).maxLength(MOST_PUPILS).distinct().optional(),
  month: vine
    .string()
    .regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
    .optional(),
  meeting: vine
    .object({
      day: day(),
      minute: vine.number({ strict: true }).withoutDecimals().range([0, 1439]),
      place: line(150),
    })
    .optional(),
  measureId: id().optional(),
})

export const letterPreviewValidator = vine.create(request())

export const newLettersValidator = vine.create({
  ...request(),
  recipients: vine.array(id()).minLength(1).maxLength(MOST_RECIPIENTS).distinct(),
})
