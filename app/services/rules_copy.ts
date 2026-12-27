import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { LucidModel } from '@adonisjs/lucid/types/model'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import Group from '#models/group'
import LoadLimit from '#models/load_limit'
import LunchRule from '#models/lunch_rule'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import Subject from '#models/subject'
import SubjectGap from '#models/subject_gap'
import SubjectLimit from '#models/subject_limit'
import Teaching from '#models/teaching'
import Unavailability from '#models/unavailability'
import { bulkInsert } from '#services/bulk_insert'
import { nameKey } from '#services/year_copy'

interface Target {
  teacherId?: string | null
  groupId?: string | null
  roomId?: string | null
}

const targetKey = ({ teacherId, groupId, roomId }: Target) =>
  [teacherId, groupId, roomId].map((id) => id ?? '').join(' ')

const limitKey = (limit: LoadLimit) => `${limit.audience} ${targetKey(limit)}`

const subjectKey = ({ subjectId, groupId }: SubjectLimit) => `${subjectId} ${groupId}`

const gapKey = ({ subjectId, otherSubjectId, kind }: SubjectGap) =>
  [subjectId, otherSubjectId, kind].join(' ')

/**
 * Takes the constraints of a year into another one. A teacher needs a course in
 * the new year, a class or a group is found by its name. Whoever already has
 * constraints keeps them: copying twice adds nothing.
 */
export default class RulesCopy {
  private teacherIds = new Set<string>()

  private groupIds = new Map<string, string>()

  private roomIds = new Set<string>()

  private subjectIds = new Set<string>()

  private teachersLeft = new Set<string>()

  private constructor(
    private yearId: string,
    private fromId: string,
    private trx: TransactionClientContract
  ) {}

  static async open(yearId: string, fromId: string, trx: TransactionClientContract) {
    const from = fromId === yearId ? null : await SchoolYear.find(fromId, { client: trx })
    if (!from) throw new ReferenceNotFound()
    const copy = new RulesCopy(yearId, fromId, trx)
    await copy.readTargets()
    return copy
  }

  /**
   * "teachersLeft" counts those who have constraints, but no course in the new year.
   */
  async run() {
    const counts = [
      await this.copyRows(Unavailability, targetKey),
      await this.copyRows(LoadLimit, limitKey),
      await this.copyRows(SubjectLimit, subjectKey),
      await this.copyRows(SubjectGap, gapKey),
      await this.copyRows(LunchRule, () => 'lunch'),
    ]
    const copied = counts.reduce((total, count) => total + count, 0)
    return { copied, teachersLeft: this.teachersLeft.size }
  }

  private async readTargets() {
    const { trx: client, yearId, fromId } = this
    const teachings = await Teaching.query({ client }).whereHas('course', (course) =>
      course.where('schoolYearId', yearId)
    )
    const groups = await Group.query({ client }).where('schoolYearId', yearId)
    const former = await Group.query({ client }).where('schoolYearId', fromId)
    const rooms = await Room.query({ client }).where('isActive', true)
    const subjects = await Subject.query({ client }).where('isActive', true)
    const byName = new Map(groups.map((group) => [nameKey(group), group.id]))
    this.teacherIds = new Set(teachings.map(({ teacherId }) => teacherId))
    this.groupIds = new Map(former.map((group) => [group.id, byName.get(nameKey(group)) ?? '']))
    this.roomIds = new Set(rooms.map(({ id }) => id))
    this.subjectIds = new Set(subjects.map(({ id }) => id))
  }

  /**
   * The rows that share a key are the constraints of one target: they are taken
   * together, or not at all.
   */
  private async copyRows<Model extends LucidModel>(
    model: Model,
    keyOf: (row: InstanceType<Model>) => string
  ) {
    const { trx: client, yearId, fromId } = this
    const rowsOf = async (schoolYearId: string) =>
      (await model.query({ client }).where('schoolYearId', schoolYearId)) as InstanceType<Model>[]
    const present = await rowsOf(yearId)
    const known = new Set(present.map(keyOf))
    const former = await rowsOf(fromId)
    const rows = former
      .flatMap((row) => this.moveRow(row.$attributes))
      .filter((values) => !known.has(keyOf(values as InstanceType<Model>)))
    await bulkInsert(model, rows as any[], client)
    return rows.length
  }

  /**
   * The row as the new year needs it, or nothing when what it is about is not there.
   */
  private moveRow({ createdAt, updatedAt, ...values }: Record<string, any>) {
    const { teacherId, groupId, roomId, subjectId, otherSubjectId } = values
    if (teacherId && !this.teacherIds.has(teacherId)) {
      this.teachersLeft.add(teacherId)
      return []
    }
    const newGroupId = groupId && this.groupIds.get(groupId)
    const isGone =
      (groupId && !newGroupId) ||
      (roomId && !this.roomIds.has(roomId)) ||
      [subjectId, otherSubjectId].some((id) => id && !this.subjectIds.has(id))
    if (isGone) return []
    const moved = groupId ? { groupId: newGroupId } : {}
    return [{ ...values, ...moved, id: randomUUID(), schoolYearId: this.yearId }]
  }
}
