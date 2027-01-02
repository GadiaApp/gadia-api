import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import Course from '#models/course'
import Group from '#models/group'
import SchoolYear from '#models/school_year'
import { bulkInsert } from '#services/bulk_insert'
import { lockOpenYear } from '#services/school_calendar'

/**
 * A class or a group keeps its name from year to year, not its identifier.
 */
export const nameKey = ({ kind, name }: Pick<Group, 'kind' | 'name'>) =>
  `${kind} ${name.toLowerCase()}`

interface CopiedContent {
  withCourses: boolean

  /**
   * False to take the classes alone: the groups are then made from what the pupils choose
   */
  withGroups?: boolean
}

const courseKey = (subjectId: string, groupIds: string[]) =>
  [subjectId, ...groupIds.toSorted()].join(' ')

/**
 * Takes the classes, the groups and the courses of a year into another one,
 * without anybody in them. What the other year already has does not change:
 * copying twice adds nothing.
 */
export default class YearCopy {
  constructor(
    private authorId: string,
    private trx: TransactionClientContract
  ) {}

  async copy(yearId: string, fromId: string, { withCourses, withGroups = true }: CopiedContent) {
    const { trx: client } = this
    const year = await lockOpenYear(yearId, client)
    const from = fromId === yearId ? null : await SchoolYear.find(fromId, { client })
    if (!from) throw new ReferenceNotFound()

    const { groupIds, added } = await this.copyGroups(year.id, from.id, withGroups)
    const courses = withCourses ? await this.copyCourses(year.id, from.id, groupIds) : 0
    return { groups: added, courses }
  }

  /**
   * "groupIds" gives the group of the new year for each former one.
   */
  private async copyGroups(yearId: string, fromId: string, withGroups: boolean) {
    const { trx: client } = this
    const present = await Group.query({ client }).where('schoolYearId', yearId)
    const former = await Group.query({ client })
      .where({ schoolYearId: fromId, isWaiting: false })
      .whereIn('kind', withGroups ? ['class', 'group'] : ['class'])
      .orderBy('id')
    const known = new Map(present.map((group) => [nameKey(group), group.id]))
    const missing = former.filter((group) => !known.has(nameKey(group)))
    const rows = missing.map(({ kind, name, levelId }) => {
      const id = randomUUID()
      known.set(nameKey({ kind, name }), id)
      return { id, schoolYearId: yearId, kind, name, levelId }
    })
    await bulkInsert(Group, rows, client)
    const groupIds = new Map(former.map((group) => [group.id, known.get(nameKey(group))!]))
    await this.copyTrainings(missing, groupIds)
    return { groupIds, added: rows.length }
  }

  private async copyTrainings(groups: Group[], groupIds: Map<string, string>) {
    const ids = groups.map(({ id }) => id)
    const links = await this.trx.from('group_trainings').whereIn('group_id', ids)
    const rows = links.map((link) => ({ ...link, group_id: groupIds.get(link.group_id)! }))
    if (rows.length > 0) await this.trx.table('group_trainings').multiInsert(rows)
  }

  /**
   * A subject that the school no longer uses stays behind, and so does a course of a group that is
   * not taken.
   */
  private async copyCourses(yearId: string, fromId: string, groupIds: Map<string, string>) {
    const { trx: client, authorId: changedBy } = this
    const coursesOf = (schoolYearId: string) =>
      Course.query({ client })
        .where({ schoolYearId })
        .preload('groups', (groups) => groups.select('id'))
        .orderBy('id')
    const present = await coursesOf(yearId)
    const known = new Set(
      present.map(({ subjectId, groups }) =>
        courseKey(
          subjectId,
          groups.map(({ id }) => id)
        )
      )
    )
    const former = await coursesOf(fromId).whereHas('subject', (subject) =>
      subject.where('isActive', true)
    )
    const missing = former
      .filter(({ groups }) => groups.every(({ id }) => groupIds.has(id)))
      .map(({ subjectId, weeklyMinutes, sharesHours, groups }) => ({
        row: {
          id: randomUUID(),
          schoolYearId: yearId,
          subjectId,
          weeklyMinutes,
          sharesHours,
          changedBy,
        },
        groupIds: groups.map(({ id }) => groupIds.get(id)!),
      }))
      .filter((course) => !known.has(courseKey(course.row.subjectId, course.groupIds)))
    await bulkInsert(
      Course,
      missing.map(({ row }) => row),
      client
    )
    const links = missing.flatMap(({ row, groupIds: ids }) =>
      ids.map((id) => ({ course_id: row.id, group_id: id, school_year_id: yearId }))
    )
    if (links.length > 0) await client.table('course_groups').multiInsert(links)
    return missing.length
  }
}
