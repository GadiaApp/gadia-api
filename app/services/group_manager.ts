import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { GroupNotFound } from '#exceptions/rights_exceptions'
import { TeacherRefused } from '#exceptions/structure_exceptions'
import Group, { type GroupKind } from '#models/group'
import HeadTeacher from '#models/head_teacher'
import { dayBefore, dayWithin } from '#services/calendar'
import { workersAmong } from '#services/role_service'
import { lockOpenYear } from '#services/school_calendar'

interface GroupValues {
  name: string
  levelId: string | null
}

/**
 * Finds a class or group with its year, which is locked and not over.
 */
export async function openGroup(id: string, client: TransactionClientContract, kind?: GroupKind) {
  const group = await Group.find(id, { client })
  if (!group || (kind && group.kind !== kind)) throw new GroupNotFound()
  return { group, year: await lockOpenYear(group.schoolYearId, client) }
}

/**
 * Creates and changes the classes and groups of a year that is not over.
 */
export default class GroupManager {
  constructor(
    private day: string,
    private trx: TransactionClientContract
  ) {}

  async create(yearId: string, values: GroupValues & { kind: GroupKind }) {
    const { id: schoolYearId } = await lockOpenYear(yearId, this.trx)
    return Group.create({ ...values, schoolYearId }, { client: this.trx })
  }

  async update(id: string, values: Partial<GroupValues>) {
    const { group } = await openGroup(id, this.trx)
    await group.merge(values).save()
  }

  /**
   * The database refuses while a pupil or a course uses it.
   */
  async remove(id: string) {
    const { group } = await openGroup(id, this.trx)
    await group.related('headTeachers').query().delete()
    await group.delete()
  }

  /**
   * Replaces the head teachers of a class from today, or from the first day of a
   * year to come.
   */
  async chooseHeadTeachers(id: string, teacherIds: string[]) {
    const { group, year } = await openGroup(id, this.trx, 'class')
    const day = dayWithin(year, this.day)
    const current = await group
      .related('headTeachers')
      .query()
      .where((open) => open.whereNull('endsOn').orWhere('endsOn', '>=', day))
    for (const link of current.filter(({ teacherId }) => !teacherIds.includes(teacherId))) {
      if (link.startsOn >= day) await link.delete()
      else await link.merge({ endsOn: dayBefore(day) }).save()
    }

    const known = new Set(current.map(({ teacherId }) => teacherId))
    const added = teacherIds.filter((teacherId) => !known.has(teacherId))
    const workers = await workersAmong(added, this.day, this.trx)
    if (workers.size < added.length) throw new TeacherRefused()
    for (const teacherId of added) {
      await HeadTeacher.create({ teacherId, groupId: id, startsOn: day }, { client: this.trx })
    }
  }
}
