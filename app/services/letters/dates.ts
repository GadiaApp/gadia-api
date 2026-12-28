import { DateTime } from 'luxon'
import type { DateTimeFormatOptions } from 'luxon'

const french = (day: string, format: DateTimeFormatOptions) => {
  const date = DateTime.fromISO(day, { zone: 'utc' })
  const text = date.setLocale('fr').toLocaleString(format)
  return date.day === 1 ? text.replace(/\b1\b/, '1er') : text
}

/** "lundi 5 octobre 2026" */
export const writeDay = (day: string) => french(day, DateTime.DATE_HUGE)

/** "octobre 2026", from "2026-10" */
export const writeMonth = (month: string) =>
  french(`${month}-02`, { month: 'long', year: 'numeric' })

/** "8 h 05", never cut at the end of a line */
export const writeTime = (minute: number) =>
  `${Math.floor(minute / 60)}\u00a0h\u00a0${String(minute % 60).padStart(2, '0')}`
