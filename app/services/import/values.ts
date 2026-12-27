import { DateTime } from 'luxon'
import type { GuardianAccess } from '#models/guardianship'
import { withoutAccents } from '#services/login_name'

const OLDEST = 120
const LONGEST_COURSE = 3000

export const ACCESSES: GuardianAccess[] = ['none', 'follow', 'full']

/**
 * A last day at school, from the arrival of the pupil to the end of the year
 */
export const isLastDay = (day: string, startsOn: string, yearEndsOn: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  DateTime.fromISO(day).isValid &&
  day >= startsOn &&
  day <= yearEndsOn

/**
 * The number that the ministry gives to a pupil (INE), without its spaces
 */
export function readNationalNumber(text: string): string | null {
  const number = text.replaceAll(/\s/g, '').toUpperCase()
  return /^[0-9A-Z]{10}[A-Z]$/.test(number) ? number : null
}

/**
 * The number that the ministry gives to its staff (NUMEN)
 */
export function readStaffNumber(text: string): string | null {
  const number = text.replaceAll(/\s/g, '').toUpperCase()
  return /^[0-9A-Z]{13}$/.test(number) ? number : null
}

/**
 * "LEFÈVRE-DUVAL" and "Lefevre Duval" are the same words.
 */
export const plain = (text: string) =>
  withoutAccents(text)
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

export const sameWords = (one: string, other: string) =>
  plain(one) !== '' && plain(one) === plain(other)

/**
 * Reads "27/01/2011" or "2011-01-27". A year with two digits is refused: nobody
 * could tell a pupil from a grandparent.
 */
export function readBirthDate(text: string, today: string): string | null {
  const typed = text.trim()
  const french = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(typed)
  const parts = french ? [french[3], french[2], french[1]] : typed.split('-')
  if (!french && !/^\d{4}-\d{2}-\d{2}$/.test(typed)) return null

  const [year, month, day] = parts.map(Number)
  const date = DateTime.utc(year, month, day)
  if (!date.isValid || year < Number(today.slice(0, 4)) - OLDEST) return null
  const read = date.toISODate()
  return read < today ? read : null
}

function countMinutes(text: string): number {
  const typed = text.trim().toLowerCase().replaceAll(/\s+/g, '')
  const only = /^(\d{1,4})(?:min|mn)$/.exec(typed)
  if (only) return Number(only[1])
  const clock = /^(\d{1,2})h([0-5]\d)?$/.exec(typed)
  if (clock) return Number(clock[1]) * 60 + Number(clock[2] ?? 0)
  return /^\d{1,2}(?:[.,]\d+)?$/.test(typed) ? Number(typed.replace(',', '.')) * 60 : Number.NaN
}

/**
 * Reads the hours of a week, such as "3", "3,5" or "3h30", as minutes.
 */
export function readMinutes(text: string): number | null {
  const minutes = countMinutes(text)
  return Number.isInteger(minutes) && minutes > 0 && minutes <= LONGEST_COURSE ? minutes : null
}

/**
 * Splits several names written in one value, each of them once.
 */
export function readList(text: string): string[] {
  const names = new Map<string, string>()
  for (const name of text.split(/[,|\n]/).map((part) => part.trim())) {
    if (plain(name) && !names.has(plain(name))) names.set(plain(name), name)
  }
  return [...names.values()]
}

const ACCESS = new Map<string, GuardianAccess>([
  ['acces complet', 'full'],
  ['complet', 'full'],
  ['suivi', 'follow'],
  ['acces suivi', 'follow'],
  ['aucun acces', 'none'],
  ['aucun', 'none'],
])

export const readAccess = (text: string): GuardianAccess | null => ACCESS.get(plain(text)) ?? null

/**
 * What tells two phone numbers apart, however they are written.
 */
export const phoneDigits = (text: string) =>
  text.replaceAll(/[^\d+]/g, '').replace(/^(?:\+33|0033)/, '0')

const STAFF_NUMBER_INSIDE = /\d{2}[\s._/-]?[a-z](?:[\s._/-]?\d){7}(?:[\s._/-]?[a-z]){3}/i

/**
 * Finds a staff number in the middle of a text too, or cut by separators
 */
export const hasStaffNumber = (text: string) =>
  STAFF_NUMBER_INSIDE.test(text) || (/\d/.test(text) && readStaffNumber(text) !== null)

/**
 * Shows that a staff number is there, without giving it. A wrong one is hidden
 * whole: its end could be most of it.
 */
export const hideStaffNumber = (text: string) =>
  `••••••••••${readStaffNumber(text) ? text.trim().slice(-3) : ''}`

const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']

/**
 * Reads "Lundi" or "lun." as 1, and "Dimanche" as 7.
 */
export function readWeekday(text: string): number | null {
  const typed = plain(text)
  const found = WEEKDAYS.findIndex((day) => day === typed || day.slice(0, 3) === typed)
  return found < 0 ? null : found + 1
}

/**
 * Reads "8h", "8h05" or "08:05:00" as minutes since midnight.
 */
export function readClock(text: string): number | null {
  const typed = text.toLowerCase().replaceAll(/\s+/g, '')
  const parts = /^(\d{1,2})[h:]([0-5]\d)?(?::[0-5]\d)?$/.exec(typed)
  if (!parts || Number(parts[1]) > 23) return null
  return Number(parts[1]) * 60 + Number(parts[2] ?? 0)
}

const WEEKS = new Map<string, 'all' | 'a' | 'b'>([
  ['', 'all'],
  ['toutes', 'all'],
  ['toutes les', 'all'],
  ['hebdomadaire', 'all'],
  ['a et b', 'all'],
  ['a b', 'all'],
  ['ab', 'all'],
  ['a', 'a'],
  ['q1', 'a'],
  ['b', 'b'],
  ['q2', 'b'],
])

/**
 * Reads the weeks of a lesson, such as "Toutes", "A" or "Semaine B". Nothing
 * means every week.
 */
export const readWeeks = (text: string) =>
  WEEKS.get(
    plain(text)
      .replaceAll(/\bsemaines?\b/g, '')
      .trim()
  ) ?? null
