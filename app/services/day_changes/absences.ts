import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { AbsenceNotFound, AbsenceOverlap } from '#exceptions/day_exceptions'
import {
  ChangedMeanwhile,
  ReferenceNotFound,
  TeacherRefused,
} from '#exceptions/structure_exceptions'
import Group from '#models/group'
import GroupAbsence from '#models/group_absence'
import Occurrence from '#models/occurrence'
import TeacherAbsence from '#models/teacher_absence'
import Teaching from '#models/teaching'
import { schoolTime } from '#services/calendar'
import { findBlocked } from '#services/day_changes/coming_back'
import {
  checkPeriod,
  covers,
  crosses,
  LONGEST_OUTING,
  type Period,
} from '#services/day_changes/period'
import { grantsOver, teachersWithin, usedGrants } from '#services/day_changes/reach'
import DaySnapshot from '#services/day_changes/snapshot'
import { whenShown } from '#services/disconnection'
import { sealContent } from '#services/import/sealed_content'
import { loadHeld } from '#services/occurrences/load'
import { holdBack, showWaiting } from '#services/occurrences/hold_back'
import { findAllOut } from '#services/occurrences/outings'
import { loadSharing } from '#services/occurrences/sharing'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'

const seal = (reason: string | null | undefined) =>
  reason ? sealContent(Buffer.from(reason, 'utf8')) : null

interface Why {
  /**
   * Hidden, and only for an absence
   */
  reason?: string | null

  /**
   * What the teacher is asked for elsewhere, for everybody at work to read
   */
  duty?: string | null

  /**
   * The outing where the teacher goes with the class
   */
  outingId?: string
}

/**
 * Absences of teachers. Their lessons keep their place, and wait for a decision.
 */
export class TeacherAbsences {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  /**
   * Declares several people at once, as for a strike. Those who are already away during a part of
   * the period keep what they have, and are told.
   */
  async declareAll(teacherIds: string[], period: Period, why: Why) {
    if (teacherIds.length === 1) {
      const { id } = await this.declare(teacherIds[0], period, why)
      return { ids: [id], alreadyAway: [] }
    }
    return this.declareEach(teacherIds, period, why)
  }

  async declareEach(teacherIds: string[], period: Period, why: Why) {
    const ids: string[] = []
    const alreadyAway: string[] = []
    for (const teacherId of teacherIds.toSorted()) {
      try {
        const { id } = await this.declare(teacherId, period, why)
        ids.push(id)
      } catch (error) {
        if (!(error instanceof AbsenceOverlap)) throw error
        alreadyAway.push(teacherId)
      }
    }
    return { ids, alreadyAway }
  }

  async declare(teacherId: string, period: Period, { reason, duty, outingId }: Why) {
    checkPeriod(period)
    await this.lockTeacher(teacherId)
    const teaching = await Teaching.query({ client: this.trx }).where({ teacherId }).first()
    if (!teaching || !(await this.follows(teacherId))) throw new TeacherRefused()
    await this.checkAlone(teacherId, period)
    const values = { teacherId, ...period, declaredBy: this.rights.personId }
    const said = duty
      ? { kind: 'duty' as const, title: duty, sealedReason: null, groupAbsenceId: outingId }
      : { kind: 'absence' as const, title: null, sealedReason: seal(reason) }
    return TeacherAbsence.create({ ...values, ...said }, { client: this.trx })
  }

  /**
   * Changes when somebody is away, or what they are asked for elsewhere. The hidden reason of an
   * absence stays as it was, and an absence never gets a title that everybody reads.
   */
  async change(id: string, period: Period, duty?: string) {
    checkPeriod(period)
    const absence = await this.open(id)
    if (duty && absence.kind !== 'duty') throw new ChangedMeanwhile()
    await this.checkAlone(absence.teacherId, period, id)
    return absence.merge({ ...period, ...(duty && { title: duty }) }).save()
  }

  async remove(id: string) {
    const absence = await this.open(id)
    await absence.delete()
    return absence
  }

  private async open(id: string) {
    const find = () => TeacherAbsence.query({ client: this.trx }).where({ id }).first()
    const seen = await find()
    if (!seen || !(await this.follows(seen.teacherId))) throw new AbsenceNotFound()
    await this.lockTeacher(seen.teacherId)
    const absence = await find()
    if (!absence) throw new AbsenceNotFound()
    return absence
  }

  private async follows(teacherId: string) {
    const followed = await teachersWithin(this.rights, [teacherId], this.trx)
    return followed.has(teacherId)
  }

  /**
   * This lock lets others name the same person as an author: two teachers can
   * declare each other at the same time.
   */
  private async lockTeacher(id: string) {
    const { rows } = await this.trx.rawQuery(
      'select id from people where id = ? for no key update',
      [id]
    )
    if (rows.length === 0) throw new ReferenceNotFound()
  }

  private async checkAlone(teacherId: string, period: Period, ignoredId?: string) {
    const known = await TeacherAbsence.query({ client: this.trx }).where({ teacherId })
    const isTaken = known.some((one) => one.id !== ignoredId && crosses(one, period))
    if (isTaken) throw new AbsenceOverlap()
  }
}

/**
 * Classes and groups that are out. The lessons whose pupils are all out are
 * cancelled, and come back with the end of the outing.
 */
export class GroupAbsences {
  readonly grants = new Set<Grant>()

  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  /**
   * Teachers who go out with the class are asked for elsewhere: their other lessons wait for a
   * decision. Those who are already away keep what they have, and are told.
   */
  async declare(groupId: string, period: Period, isUrgent: boolean, escortIds: string[] = []) {
    checkPeriod(period, LONGEST_OUTING)
    const group = await this.reach(groupId)
    await this.forgetOver()
    const known = await GroupAbsence.query({ client: this.trx })
      .where({ groupId })
      .whereNull('seenUntil')
    if (known.some((one) => crosses(one, period))) throw new AbsenceOverlap()
    const shownAt = whenShown(isUrgent)
    const absence = await GroupAbsence.create(
      {
        groupId,
        schoolYearId: group.schoolYearId,
        ...period,
        shownAt,
        declaredBy: this.rights.personId,
      },
      { client: this.trx }
    )
    const found = await findAllOut({ absenceId: absence.id, now: schoolTime() }, this.trx)
    const ids = found.map(({ id }) => id)
    await holdBack(ids, shownAt, this.trx)
    await this.write(ids, { is_cancelled: true, group_absence_id: absence.id }, shownAt)
    if (isUrgent) await showWaiting(ids, this.trx)
    const teachers = new TeacherAbsences(this.rights, this.trx)
    const duty = `Sortie : ${group.name}`
    const { alreadyAway } = await teachers.declareEach(escortIds, period, {
      duty,
      outingId: absence.id,
    })
    return { id: absence.id, alreadyAway }
  }

  /**
   * The lessons that have begun stay cancelled: the class was not there. So do
   * those that cannot come back, because their teacher, their room or their pupils
   * are now taken: somebody has to look at them.
   */
  async remove(id: string, isUrgent: boolean) {
    const find = () =>
      GroupAbsence.query({ client: this.trx }).where({ id }).whereNull('seenUntil').first()
    const seen = await find()
    if (!seen) throw new AbsenceNotFound()
    await this.reach(seen.groupId)
    const absence = await find()
    if (!absence) throw new AbsenceNotFound()
    await TeacherAbsence.query({ client: this.trx }).where({ groupAbsenceId: id }).delete()
    const shownAt = whenShown(isUrgent)
    const linked = await this.listLinked(absence)
    await absence.merge({ seenUntil: DateTime.now() }).save()

    const now = schoolTime()
    const ids = linked.map((one) => one.id)
    const still = await findAllOut({ ids, withCancelled: true, now }, this.trx)
    for (const { id: lessonId, absenceId } of still) await this.link([lessonId], absenceId)
    const left = linked.filter((one) => still.every((other) => other.id !== one.id))
    const blocked = await this.findBlocked(absence, left)
    const freed = left.map((one) => one.id).filter((one) => !blocked.includes(one))
    await this.link(blocked, null)
    await holdBack(freed, shownAt, this.trx)
    await this.write(freed, { is_cancelled: false, group_absence_id: null }, shownAt)
    if (isUrgent) await showWaiting(freed, this.trx)

    const isSeen = absence.shownAt === null || absence.shownAt <= DateTime.now()
    if (shownAt && isSeen) await absence.merge({ seenUntil: shownAt }).save()
    else await absence.delete()
    return { id: absence.id, keptCancelled: blocked }
  }

  /**
   * The lessons to come that outings have cancelled during this one: another
   * outing can hold the link of a lesson that both cancel.
   */
  private listLinked(absence: GroupAbsence) {
    const { day, minute } = schoolTime()
    return Occurrence.query({ client: this.trx })
      .where({ schoolYearId: absence.schoolYearId })
      .whereNotNull('groupAbsenceId')
      .whereRaw('(held_on, start_minute) > (?, ?)', [day, minute])
      .whereRaw('(held_on, start_minute) < (?, ?)', [absence.endsOn, absence.endMinute])
      .whereRaw('(held_on, end_minute) > (?, ?)', [absence.startsOn, absence.startMinute])
      .preload('teachers')
      .preload('groups')
      .preload('rooms')
  }

  private async findBlocked(absence: GroupAbsence, lessons: Occurrence[]) {
    if (lessons.length === 0) return []
    const days = { from: absence.startsOn, to: absence.endsOn }
    const snapshot = await DaySnapshot.load(absence.schoolYearId, days, this.trx)
    return findBlocked(lessons, snapshot).map(({ id }) => id)
  }

  private async link(ids: string[], absenceId: string | null) {
    const rows = this.trx.from('occurrences').whereRaw('id = any(?)', [ids])
    await rows.update({ group_absence_id: absenceId })
  }

  /**
   * Erases the outings that the families no longer see either.
   */
  private async forgetOver() {
    const now = DateTime.now().toJSDate()
    await this.trx.from('group_absences').where('seen_until', '<=', now).delete()
  }

  private async write(ids: string[], values: object, shownAt: DateTime | null) {
    const now = DateTime.now().toJSDate()
    await this.trx
      .from('occurrences')
      .whereRaw('id = any(?)', [ids])
      .update({
        ...values,
        changed_by: this.rights.personId,
        changed_at: now,
        updated_at: now,
        shown_at: shownAt?.toJSDate() ?? null,
        version: this.trx.raw('version + 1'),
      })
  }

  private async reach(groupId: string) {
    const group = await Group.find(groupId, { client: this.trx })
    const grants = group ? grantsOver(this.rights, [group]) : []
    if (!group || grants.length === 0) throw new AbsenceNotFound()
    for (const grant of usedGrants(grants)) this.grants.add(grant)
    await lockOpenYear(group.schoolYearId, this.trx)
    return group
  }
}

/**
 * Tells what an outing would do before somebody notes it: every lesson of these
 * pupils, those that it cancels, and those that the escorts leave to others. The outing is really written, then undone:
 * the answer follows the same rules.
 */
export async function previewOuting(
  rights: Rights,
  { groupId, period, escortIds }: { groupId: string; period: Period; escortIds?: string[] },
  trx: TransactionClientContract
) {
  const { schoolYearId } = await Group.findOrFail(groupId, { client: trx })
  const days = { from: period.startsOn, to: period.endsOn }
  const held = await loadHeld(schoolYearId, days, trx)
  const groupIds = [groupId, ...held.flatMap((one) => one.groupIds)]
  const sharesPupils = await loadSharing(groupIds, trx)
  const outings = new GroupAbsences(rights, trx)
  const outing = await outings.declare(groupId, period, true, escortIds)
  const cancelled = await Occurrence.query({ client: trx }).where('groupAbsenceId', outing.id)
  const given = await Occurrence.query({ client: trx })
    .where({ schoolYearId, isCancelled: false })
    .whereBetween('heldOn', [days.from, days.to])
    .whereHas('teachers', (teacher) => teacher.whereIn('people.id', escortIds ?? []))
  return {
    ids: held
      .filter((one) => covers(period, one) && sharesPupils([groupId], one.groupIds, one.heldOn))
      .map(({ id }) => id),
    cancelledIds: cancelled.map((one) => one.id),
    leftIds: given.filter((one) => covers(period, one)).map((one) => one.id),
    alreadyAway: outing.alreadyAway,
  }
}
