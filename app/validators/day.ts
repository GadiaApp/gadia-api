import { DateTime } from 'luxon'
import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import { yearAfter } from '#services/calendar'

/**
 * Refuses the days that do not exist, before PostgreSQL does.
 */
const isDay = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  const { isValid } = DateTime.fromISO(String(value))
  if (!isValid) field.report('The {{ field }} field must be a day such as 2026-09-01', 'day', field)
})

/**
 * Day such as "2026-09-01"
 */
export const day = () =>
  vine
    .string()
    .regex(/^(19|20)\d{2}-\d{2}-\d{2}$/)
    .use(isDay())

/**
 * The end of a period that begins at another field: not before it, and at most one year later
 */
export const isWithinYear = vine.createRule(
  (value: unknown, start: string, field: FieldContext) => {
    const from = field.parent[start]
    if (typeof value !== 'string' || typeof from !== 'string') return
    const isRight = from <= value && value <= yearAfter(from)
    if (!isRight) field.report('This period is not in order, or is too long', 'period', field)
  }
)
