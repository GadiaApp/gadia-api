import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { GroupNotFound } from '#exceptions/rights_exceptions'
import { LastingGain, ReferenceNotFound, TeacherRefused } from '#exceptions/structure_exceptions'
import Group, { type GroupKind } from '#models/group'
import HeadTeacher from '#models/head_teacher'
import Training from '#models/training'
import { dayBefore, dayWithin } from '#services/calendar'
import { isOnlyLent } from '#services/lasting_gain'
import type { Rights } from '#services/rights_service'
import { workersAmong } from '#services/role_service'
import { lockOpenYear } from '#services/school_calendar'

interface GroupValues {
  name: string
  levelId: string | null
  isHiddenOnDisplays?: boolean
  plannedSize?: number | null
}

/**
 * Finds a class or group with its year, which is locked and not over.
 */
export async function openGroup(id: string, client: TransactionClientContract, kind?: GroupKind) {
  const group = await Group.find(id, { client })
  if (!group || (kind && group.kind !== kind)) throw new GroupNotFound(id)
  const year = await lockOpenYear(group.schoolYearId, client)
  const current = await Group.query({ client }).where({ id }).forUpdate().first()
  if (!current) throw new GroupNotFound(id)
  return { group: current, year }
}

/**
 * Creates and changes the classes and groups of a year that is not over.
 */
export default class GroupManager {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  async create(yearId: string, values: GroupValues & { kind: GroupKind }) {
    const { id: schoolYearId } = await lockOpenYear(yearId, this.trx)
    return Group.create({ ...values, schoolYearId }, { client: this.trx })
  }

  /**
   * The level decides who follows the pupils of a class: a lent right does not
   * change it.
   */
  async update(id: string, values: Partial<GroupValues>) {
    const { group } = await openGroup(id, this.trx)
    const isMoved = values.levelId !== undefined && values.levelId !== group.levelId
    if (isMoved && isOnlyLent(this.rights, 'class.manage')) throw new LastingGain(id)
    if (isMoved) await group.related('trainings').detach()
    await group.merge(values).save()
  }

  /**
   * What the pupils of a class follow, among the trainings of its level
   */
  async chooseTrainings(id: string, trainingIds: string[]) {
    const { group } = await openGroup(id, this.trx, 'class')
    const found = await Training.query({ client: this.trx }).whereIn('id', trainingIds)
    const areKnown = found.length === trainingIds.length
    if (!areKnown || found.some(({ levelId }) => levelId !== group.levelId))
      throw new ReferenceNotFound()
    await group.related('trainings').sync(trainingIds)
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
    const day = dayWithin(year, this.rights.day)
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
    const workers = await workersAmong(added, this.rights.day, this.trx)
    if (workers.size < added.length) throw new TeacherRefused()
    for (const teacherId of added) {
      await HeadTeacher.create({ teacherId, groupId: id, startsOn: day }, { client: this.trx })
    }
  }
}
