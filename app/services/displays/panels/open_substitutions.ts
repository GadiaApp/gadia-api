import vine from '@vinejs/vine'
import { definePanel } from '#services/displays/panel'
import { describePublicly } from '#services/displays/public_lesson'
import { listStanding } from '#services/offers/standing_offers'
import { readRealLessons } from '#services/schedules'

const settings = vine.create({})

/**
 * Lessons that nobody has taken yet, today and on the next day of school. Neither the teacher who is
 * away nor those who were asked are named.
 */
export default definePanel({
  check: (values) => settings.validate(values),
  async read(_settings, { school }) {
    const next = school.nextOpening()?.day ?? school.day
    const offers = await listStanding({ from: school.day, to: next })
    const offered = new Set(offers.map(({ occurrenceId }) => occurrenceId))
    const days = [...new Set(offers.map(({ heldOn }) => heldOn))]
    const lessons = []
    for (const day of days) {
      for (const lesson of await readRealLessons(day)) {
        if (!offered.has(lesson.id)) continue
        const { id, startMinute, endMinute, subject, groups } = describePublicly(lesson, false)
        const rooms = lesson.rooms.map(({ name }) => name)
        lessons.push({ id, day, startMinute, endMinute, subject, groups, rooms })
      }
    }
    return {
      kind: 'open_substitutions' as const,
      lessons: lessons.toSorted(
        (one, other) => one.day.localeCompare(other.day) || one.startMinute - other.startMinute
      ),
    }
  },
  isEmpty: ({ lessons }) => lessons.length === 0,
  empty: { kind: 'open_substitutions' as const, lessons: [] },
})
