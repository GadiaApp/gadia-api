import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { YearStarted } from '#exceptions/form_exceptions'
import { YearHasTimetable } from '#exceptions/structure_exceptions'
import Timetable from '#models/timetable'
import { lockOpenYear, stateOf } from '#services/school_calendar'

/**
 * What the pupils want and what the school decided for them
 */
const WISHES = [
  'pupil_choices',
  'pupil_options',
  'pupil_trainings',
  'orientation_requests',
  'orientation_decisions',
  'placement_wishes',
  'elective_settings',
  'class_settings',
]

/**
 * Empties a year that has not started: its classes, its groups, its courses and who was in them.
 * The year, its calendar, its subjects and its forms on paper stay. With a timetable, even a
 * draft, nothing happens: somebody has to delete it first.
 */
export async function resetYear(
  yearId: string,
  keepsWishes: boolean,
  trx: TransactionClientContract
) {
  const year = await lockOpenYear(yearId, trx)
  if (stateOf(year) !== 'upcoming') throw new YearStarted()
  const timetable = await Timetable.query({ client: trx }).where('schoolYearId', year.id).first()
  if (timetable) throw new YearHasTimetable()

  const ofYear = (table: string) => trx.from(table).where('school_year_id', year.id)
  const within = (table: string, column: string, owner: string) =>
    trx.from(table).whereIn(column, ofYear(owner).select('id'))
  for (const table of ['elective_plans', 'class_plans', ...(keepsWishes ? [] : WISHES)])
    await ofYear(table).delete()
  await within('teachings', 'course_id', 'courses').delete()
  await ofYear('course_groups').delete()
  const courses = await ofYear('courses').delete()
  await within('head_teachers', 'group_id', 'groups').delete()
  await within('enrolments', 'group_id', 'groups').delete()
  const groups = await ofYear('groups').delete()
  return { groups: Number(groups), courses: Number(courses) }
}
