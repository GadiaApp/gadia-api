import { DateTime } from 'luxon'
import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import { REPAIR_SCOPES } from '#contracts/solver'
import { day } from '#validators/day'

const MOST_DAYS = 21
const MOST_LETTERS = 300
const MINUTES = 1440

const id = () => vine.string().uuid().toLowerCase()
const params = () => vine.object({ id: id() })
const minute = () => vine.number().withoutDecimals().range([0, MINUTES])

const isShort = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  const { from } = field.data
  if (typeof value !== 'string' || typeof from !== 'string') return
  const length = DateTime.fromISO(value).diff(DateTime.fromISO(from), 'days').days
  if (length >= MOST_DAYS) field.report('This period is too long', 'shortPeriod', field)
})

const choice = () => ({
  params: params(),
  version: vine.number().withoutDecimals().positive(),
  isUrgent: vine.boolean(),
})

const period = () => ({
  startsOn: day(),
  startMinute: minute(),
  endsOn: day(),
  endMinute: minute(),
})

export const dayValidator = vine.create({ params: vine.object({ day: day() }) })

export const placesValidator = vine.create({
  params: params(),
  from: day(),
  to: day().use(isShort()),
})

export const freeRoomsValidator = vine.create({
  params: params(),
  day: day().optional(),
  startMinute: minute().optional().requiredIfExists('day'),
})

export const substituteValidator = vine.create({
  ...choice(),
  teacherId: id(),
  absentId: id().nullable(),
})

export const choiceValidator = vine.create(choice())

export const moveValidator = vine.create({
  ...choice(),
  day: day(),
  startMinute: minute(),
  roomIds: vine.array(id()).distinct().maxLength(10).optional(),
})

/**
 * The moves of a repair, seen and accepted together
 */
export const movesValidator = vine.create({
  isUrgent: vine.boolean(),
  moves: vine
    .array(
      vine.object({
        id: id(),
        version: vine.number().withoutDecimals().positive(),
        day: day(),
        startMinute: minute(),
        roomIds: vine.array(id()).distinct().maxLength(10).optional(),
      })
    )
    .minLength(1)
    .maxLength(50)
    .distinct('id'),
})

export const dayRepairValidator = vine.create({
  params: vine.object({ day: day() }),
  lessonIds: vine.array(id()).distinct().minLength(1).maxLength(30),
  scope: vine.enum(REPAIR_SCOPES),
})

export const lessonRoomsValidator = vine.create({
  ...choice(),
  roomIds: vine.array(id()).distinct().maxLength(10),
})

export const exchangeValidator = vine.create({
  ...choice(),
  other: vine.object({ id: id(), version: vine.number().withoutDecimals().positive() }),
})

export const teacherAbsenceValidator = vine.create({
  teacherId: id(),
  ...period(),
  reason: vine.string().trim().maxLength(MOST_LETTERS).nullable().optional(),
})

export const absencePeriodValidator = vine.create({ params: params(), ...period() })

export const outingValidator = vine.create({
  groupId: id(),
  ...period(),
  isUrgent: vine.boolean().optional(),
})

export const outingEndValidator = vine.create({ params: params(), isUrgent: vine.boolean() })
