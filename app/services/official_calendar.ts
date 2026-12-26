import { DateTime } from 'luxon'
import vine from '@vinejs/vine'
import { ACADEMIES, type Academy } from '#contracts/academies'
import { OfficialCalendarUnreachable } from '#exceptions/structure_exceptions'
import type { ClosureKind } from '#models/closed_period'

const HOLIDAYS =
  'https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-calendrier-scolaire/records'
const PUBLIC_HOLIDAYS = 'https://calendrier.api.gouv.fr/jours-feries'
const TIMEOUT_MS = 10_000

/**
 * Both sources write their dates at the time of Paris, even for the academies
 * overseas
 */
const ZONE = 'Europe/Paris'

const holidaysAnswer = vine.create({
  results: vine
    .array(
      vine.object({
        description: vine.string().trim().minLength(1).maxLength(90),
        population: vine.string().trim().maxLength(100).nullable().optional(),
        start_date: vine.string().regex(/^\d{4}-\d{2}-\d{2}T/),
        end_date: vine
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}T/)
          .nullable()
          .optional(),
      })
    )
    .maxLength(100),
})

interface Period {
  startsOn: string
  endsOn: string
}

/**
 * "isLocal" marks a closure that only a part of the academy has
 */
export interface OfficialClosure extends Period {
  name: string
  kind: ClosureKind
  isLocal: boolean
}

async function read(url: string): Promise<any> {
  try {
    const answer = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'application/json' },
    })
    if (!answer.ok) throw new Error(`Status ${answer.status}`)
    return await answer.json()
  } catch (cause) {
    throw new OfficialCalendarUnreachable({ cause })
  }
}

const dayOf = (moment: string) => DateTime.fromISO(moment, { zone: ZONE }).toISODate()!
const dayBefore = (day: string) =>
  DateTime.fromISO(day, { zone: 'utc' }).minus({ days: 1 }).toISODate()!
const isSunday = (day: string) => DateTime.fromISO(day, { zone: 'utc' }).weekday === 7

/**
 * "Vacances d'Hiver" becomes "Vacances d’hiver": only a feast keeps its capital
 */
const tidy = (text: string) =>
  text
    .replace(/^Début des /, '')
    .replaceAll("'", '’')
    .replace(/(?<=Vacances d(?:e |’))(Hiver|Printemps|Été)/, (season) => season.toLowerCase())

/**
 * The published end is the day when the lessons start again, except for a single
 * day. The summer often has no end yet: it goes on until the end of the year.
 */
function endOf(description: string, startsOn: string, end: string, year: Period) {
  if (description.startsWith('Début')) return year.endsOn
  return end > startsOn ? dayBefore(end) : startsOn
}

async function readHolidays(academy: Academy, year: Period): Promise<OfficialClosure[]> {
  const [location] = ACADEMIES[academy]
  const where = [
    `location = "${location}"`,
    `end_date >= date'${year.startsOn}'`,
    `start_date <= date'${year.endsOn}'`,
  ].join(' and ')
  const url = `${HOLIDAYS}?${new URLSearchParams({ where, order_by: 'start_date', limit: '100' })}`
  const [error, answer] = await holidaysAnswer.tryValidate(await read(url))
  if (error) throw new OfficialCalendarUnreachable({ cause: error })
  return answer.results
    .filter(({ population }) => !/enseignants|premier degré/i.test(population ?? ''))
    .map(({ description, population, start_date: start, end_date: end }) => {
      const startsOn = dayOf(start)
      const isLocal = !!population && population !== '-' && !/^élèves/i.test(population)
      return {
        name: isLocal ? `${tidy(description)} (${population})`.slice(0, 100) : tidy(description),
        kind: /^pont/i.test(description) ? 'bridge' : 'holidays',
        startsOn,
        endsOn: endOf(description, startsOn, dayOf(end ?? start), year),
        isLocal,
      }
    })
}

async function readPublicHolidays(academy: Academy, year: Period): Promise<OfficialClosure[]> {
  const [, territory] = ACADEMIES[academy]
  const years = new Set([year.startsOn.slice(0, 4), year.endsOn.slice(0, 4)])
  const answers = await Promise.all(
    [...years].map((one) => read(`${PUBLIC_HOLIDAYS}/${territory}/${one}.json`))
  )
  const days = answers.flatMap((answer) => Object.entries(answer ?? {}))
  return days.map(([day, name]) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || typeof name !== 'string' || !name) {
      throw new OfficialCalendarUnreachable()
    }
    const text = tidy(name).slice(0, 100)
    return { name: text, kind: 'public_holiday', startsOn: day, endsOn: day, isLocal: false }
  })
}

const contains = (outer: Period, inner: Period) =>
  outer.startsOn <= inner.startsOn && inner.endsOn <= outer.endsOn

/**
 * Reads the holidays, the bridges and the public holidays of an academy during a
 * school year. A public holiday during the holidays, or on a Sunday, closes
 * nothing more. Nothing about the school leaves Gadia.
 */
export async function readOfficialCalendar(academy: Academy, year: Period) {
  const [holidays, days] = await Promise.all([
    readHolidays(academy, year),
    readPublicHolidays(academy, year),
  ])
  const within = holidays
    .map((one) => ({
      ...one,
      startsOn: one.startsOn < year.startsOn ? year.startsOn : one.startsOn,
      endsOn: one.endsOn > year.endsOn ? year.endsOn : one.endsOn,
    }))
    .filter(({ startsOn, endsOn }) => startsOn <= endsOn)
  const general = within.filter(({ isLocal }) => !isLocal)
  const useful = days.filter(
    (day) =>
      contains(year, day) &&
      !isSunday(day.startsOn) &&
      !general.some((holiday) => contains(holiday, day))
  )
  return [...within, ...useful].sort((a, b) => a.startsOn.localeCompare(b.startsOn))
}
