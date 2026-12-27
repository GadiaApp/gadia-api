import { DateTime } from 'luxon'
import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import { day } from '#validators/day'

const MOST_DAYS = 42
const MOST_DAYS_OF_SCHOOL = 7

const id = () => vine.string().uuid().toLowerCase()

/**
 * Refuses a period that would read too many lessons at once.
 */
const isShort = vine.createRule((value: unknown, most: number, field: FieldContext) => {
  const { from } = field.data
  if (typeof value !== 'string' || typeof from !== 'string') return
  const length = DateTime.fromISO(value).diff(DateTime.fromISO(from), 'days').days
  if (length >= most) field.report('This period is too long', 'shortPeriod', field)
})

export const scheduleValidator = vine.create({
  params: vine.object({ id: id() }),
  from: day(),
  to: day().use(isShort(MOST_DAYS)),
})

export const schoolScheduleValidator = vine.create({
  from: day(),
  to: day().use(isShort(MOST_DAYS_OF_SCHOOL)),
})

export const choicesValidator = vine.create({ day: day().optional() })
