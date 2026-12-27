import { DateTime } from 'luxon'
import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import { ATTENDANCE_STATES, EXIT_PLACES } from '#contracts/attendance'

const MOST_PUPILS = 1000
const MINUTES = 1440

const id = () => vine.string().uuid().toLowerCase()
const minute = () => vine.number({ strict: true }).withoutDecimals().range([0, MINUTES])

const isMoment = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  const { isValid, year } = DateTime.fromISO(String(value))
  const isPlausible = isValid && year >= 1970 && year < 2200
  if (!isPlausible) field.report('This is not a moment', 'moment', field)
})

const noted = () => ({
  state: vine.enum(ATTENDANCE_STATES),
  lateMinutes: minute().nullable(),
  exit: vine
    .object({ to: vine.enum(EXIT_PLACES), minute: minute(), returnMinute: minute().nullable() })
    .nullable(),
  seen: vine.number({ strict: true }).withoutDecimals().range([0, 1_000_000]),
})

const sending = () => ({
  id: id(),
  deviceTime: vine.string().maxLength(40).use(isMoment()),
})

export const rollCallValidator = vine.create({
  params: vine.object({ id: id() }),
  ...sending(),
  login: vine.string().maxLength(255).optional(),
  pupils: vine
    .array(vine.object({ pupilId: id(), ...noted() }))
    .distinct('pupilId')
    .maxLength(MOST_PUPILS),
})

export const pupilNoteValidator = vine.create({
  params: vine.object({ id: id(), pupilId: id() }),
  ...sending(),
  ...noted(),
})
