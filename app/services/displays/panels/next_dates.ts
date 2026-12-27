import { DateTime } from 'luxon'
import vine from '@vinejs/vine'
import Term from '#models/term'
import { definePanel } from '#services/displays/panel'

const MOST_DATES = 4
const settings = vine.create({})

/**
 * Next holidays, closed days and ends of terms, from the calendar of the school.
 * Two plans can end a term of the same name on the same day: it is written once.
 */
export default definePanel({
  check: (values) => settings.validate(values),
  async read(_settings, { school }) {
    const daysUntil = (day: string) =>
      DateTime.fromISO(day, { zone: 'utc' }).diff(
        DateTime.fromISO(school.day, { zone: 'utc' }),
        'days'
      ).days
    const closures = school.closures
      .filter(({ startsOn }) => startsOn > school.day)
      .map(({ id, name, startsOn, endsOn }) => ({
        id,
        name,
        type: 'closure' as const,
        day: startsOn,
        resumesOn: school.nextOpening(endsOn)?.day ?? null,
        days: daysUntil(startsOn),
      }))
    const terms = await Term.query().where('endsOn', '>=', school.day).orderBy('endsOn').limit(40)
    const known = new Set<string>()
    const ends = terms
      .filter(({ name, endsOn }) => {
        const key = `${name} ${endsOn}`
        return !known.has(key) && known.add(key)
      })
      .map(({ id, name, endsOn }) => ({
        id,
        name,
        type: 'term_end' as const,
        day: endsOn,
        resumesOn: null,
        days: daysUntil(endsOn),
      }))
    return {
      kind: 'next_dates' as const,
      dates: [...closures, ...ends]
        .sort((one, other) => one.day.localeCompare(other.day))
        .slice(0, MOST_DATES),
    }
  },
  isEmpty: ({ dates }) => dates.length === 0,
  empty: { kind: 'next_dates' as const, dates: [] },
})
