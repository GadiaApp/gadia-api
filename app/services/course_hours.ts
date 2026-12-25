import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Course from '#models/course'
import { lockOpenYear } from '#services/school_calendar'

export interface LevelHours {
  subjectId: string
  levelId: string
  weeklyMinutes: number | null
}

/**
 * Gives the same duration to a subject in all the classes and groups of a level.
 * A course that also gathers another level keeps its own. Returns how many
 * courses have changed.
 */
export async function setLevelHours(
  yearId: string,
  hours: LevelHours[],
  changedBy: string | null,
  trx: TransactionClientContract
) {
  const { id: schoolYearId } = await lockOpenYear(yearId, trx)
  let changed = 0
  for (const { subjectId, levelId, weeklyMinutes } of hours) {
    const courses = await Course.query({ client: trx })
      .where({ schoolYearId, subjectId })
      .whereHas('groups', (group) => group.where('groups.level_id', levelId))
      .whereDoesntHave('groups', (group) =>
        group.whereNull('groups.level_id').orWhereNot('groups.level_id', levelId)
      )
      .orderBy('id')
      .forUpdate()
    for (const course of courses) {
      if (course.weeklyMinutes === weeklyMinutes) continue
      await course.merge({ weeklyMinutes, changedBy, version: course.version + 1 }).save()
      changed++
    }
  }
  return changed
}
