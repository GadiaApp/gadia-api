import { DateTime } from 'luxon'
import { column } from '@adonisjs/lucid/orm'

/**
 * Column that holds a day without a time, as text such as "2026-09-01". The
 * driver of PostgreSQL reads it as midnight in the time zone of the process.
 */
export function dayColumn() {
  return column({
    consume: (value: Date | string | null) =>
      value instanceof Date ? DateTime.fromJSDate(value).toISODate() : value,
  })
}
