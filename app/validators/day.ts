import { DateTime } from 'luxon'
import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'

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
