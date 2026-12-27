import { DateTime } from 'luxon'
import vine from '@vinejs/vine'
import TeacherAbsence from '#models/teacher_absence'
import { definePanel } from '#services/displays/panel'
import { byName, describeName } from '#services/names'

const settings = vine.create({ span: vine.enum(['today', 'week'] as const) })

/**
 * Who is away, and when. The reason is never read.
 */
export default definePanel({
  check: (values) => settings.validate(values),
  async read({ span }, { school }) {
    const { day, minute } = school
    const until =
      span === 'week' ? DateTime.fromISO(day, { zone: 'utc' }).endOf('week').toISODate()! : day
    const absences = await TeacherAbsence.query()
      .select('id', 'teacherId', 'startsOn', 'startMinute', 'endsOn', 'endMinute')
      .where('startsOn', '<=', until)
      .whereRaw('(ends_on, end_minute) > (?, ?)', [day, minute])
      .preload('teacher')
    return {
      kind: 'absent_teachers' as const,
      span,
      absences: absences
        .map(({ id, teacher, startsOn, startMinute, endsOn, endMinute }) => {
          const { firstName, lastName } = describeName(teacher)
          return { id, firstName, lastName, startsOn, startMinute, endsOn, endMinute }
        })
        .sort((one, other) => one.startsOn.localeCompare(other.startsOn) || byName(one, other)),
    }
  },
  isEmpty: ({ absences }) => absences.length === 0,
  empty: { kind: 'absent_teachers' as const, span: 'today' as const, absences: [] },
})
