import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import {
  ChangedMeanwhile,
  InUse,
  LastingGain,
  ReferenceNotFound,
  StructureNotFound,
  TeacherRefused,
} from '#exceptions/structure_exceptions'
import Course from '#models/course'
import Lesson from '#models/lesson'
import Person from '#models/person'
import type SchoolYear from '#models/school_year'
import Teaching from '#models/teaching'
import { dropAgreements } from '#services/conflict_agreements'
import { dayBefore } from '#services/calendar'
import { isOnlyLent } from '#services/lasting_gain'
import { syncOccurrences } from '#services/occurrences/sync'
import PersonScope from '#services/person_scope'
import type { Rights } from '#services/rights_service'
import { workersAmong } from '#services/role_service'
import { checkInside, lockOpenYear } from '#services/school_calendar'
import SecurityLog from '#services/security_log'
import { lockRow } from '#services/structure_change'
import { addSubjectTeachers } from '#services/subject_teachers'
import { keepTeachers } from '#services/teacher_choice'
import { restartAccount } from '#services/worker_account'

interface TeachingInput {
  id?: string
  teacherId: string
  startsOn?: string
  endsOn?: string | null

  /**
   * Their part, when the teachers share the hours. Left out, it stays the same.
   */
  weeklyMinutes?: number | null
}

export interface CourseInput {
  subjectId: string
  groupIds: string[]
  weeklyMinutes: number | null

  /**
   * True when each lesson has one of the teachers, instead of all of them
   */
  sharesHours?: boolean
  teachers: TeachingInput[]
}

/**
 * What a course gives to its teachers. The names are for the log only: a class
 * and a group can have the same one.
 */
interface Content {
  subjectId: string
  groupIds: string[]
  names: string
}

const isSame = (one: Content, other: Content) =>
  one.subjectId === other.subjectId && one.groupIds.join() === other.groupIds.join()

const describeTeachings = (teachings: Teaching[]) =>
  teachings
    .map(({ teacherId, startsOn, endsOn }) => [teacherId, startsOn, endsOn].join(' '))
    .toSorted()
    .join()

interface Written {
  year: SchoolYear
  current: Teaching[]
  teachers: TeachingInput[]

  /**
   * What was taught before the change
   */
  former: Content
}

/**
 * Creates and changes the courses of a year that is not over, with those who
 * teach them. "confirm" runs before somebody new starts to teach: they will see
 * pupils.
 */
export default class CourseManager {
  constructor(
    private rights: Rights,
    private author: Author,
    private trx: TransactionClientContract,
    private confirm: () => Promise<void>
  ) {}

  async create(yearId: string, input: CourseInput) {
    const year = await lockOpenYear(yearId, this.trx)
    const course = await Course.create(
      {
        schoolYearId: year.id,
        subjectId: input.subjectId,
        weeklyMinutes: input.weeklyMinutes,
        sharesHours: input.sharesHours ?? false,
      },
      { client: this.trx }
    )
    await this.fill(course, year, input)
    return course
  }

  async change(id: string, version: number, input: CourseInput) {
    const { course, year } = await this.open(id)
    if (course.version !== version) throw new ChangedMeanwhile()
    const { subjectId, weeklyMinutes, sharesHours = course.sharesHours } = input
    await course.merge({ subjectId, weeklyMinutes, sharesHours, version: version + 1 }).save()
    await this.fill(course, year, input)
    await syncOccurrences(year.id, this.trx, [course.id])
  }

  /**
   * A course that somebody has taught stays: it tells who had access to whom.
   */
  async remove(id: string) {
    const { course } = await this.open(id)
    const teachings = await course.related('teachings').query()
    this.refuseOwnGain(teachings)
    if (teachings.some(({ startsOn }) => startsOn < this.rights.day)) throw new InUse()
    const place = await this.describe(course)
    for (const teaching of teachings) {
      await this.note('teaching_ended', teaching, place)
      await teaching.delete()
    }
    await course.delete()
  }

  private async open(id: string) {
    const found = await Course.find(id, { client: this.trx })
    if (!found) throw new StructureNotFound()
    const year = await lockOpenYear(found.schoolYearId, this.trx)
    return { course: await lockRow(Course, id, this.trx), year }
  }

  private async fill(course: Course, year: SchoolYear, { groupIds, teachers }: CourseInput) {
    const current = await course.related('teachings').query()
    this.refuseOwnGain([...current, ...teachers])
    const taught = describeTeachings(current)
    const former = await this.describe(course)
    await course.merge({ changedBy: this.author.actorId }).save()
    const links = groupIds.map((id) => [id, { school_year_id: year.id }])
    await course.related('groups').sync(Object.fromEntries(links), true, this.trx)

    const teacherIds = [...new Set(teachers.map(({ teacherId }) => teacherId))]
    await Person.query({ client: this.trx }).whereIn('id', teacherIds).orderBy('id').forUpdate()
    const workers = await workersAmong(teacherIds, this.rights.day, this.trx)
    await this.checkTeachers(teacherIds.filter((id) => !workers.has(id)))
    await this.writeTeachings(course, { year, current, teachers, former })
    await this.dropAgreements(course, former, taught)
    const isMoved = former.subjectId !== course.subjectId
    const chosen = teachers.filter(({ id }) => isMoved || !id).map(({ teacherId }) => teacherId)
    await addSubjectTeachers(course.subjectId, [...new Set(chosen)], this.trx)

    const now = await workersAmong(teacherIds, this.rights.day, this.trx)
    const starting = teacherIds.filter((id) => now.has(id) && !workers.has(id))
    if (starting.length === 0) return
    await new PersonScope(this.rights, this.trx).forNewTeachers(starting)
    await this.confirm()
    for (const id of starting) await restartAccount(id, this.trx)
  }

  /**
   * A conflict was accepted for these pupils and these teachers.
   */
  private async dropAgreements(course: Course, { groupIds }: Content, taught: string) {
    const next = await this.describe(course)
    const teachings = await course.related('teachings').query()
    const isSameOnes = describeTeachings(teachings) === taught
    if (isSameOnes && next.groupIds.join() === groupIds.join()) return
    const lessons = await Lesson.query({ client: this.trx }).where('courseId', course.id)
    await dropAgreements(
      lessons.map(({ id }) => id),
      this.trx
    )
  }

  /**
   * With a lent right only, somebody would keep the pupils after the loan.
   */
  private refuseOwnGain(teachers: { teacherId: string }[]) {
    const isOwn = teachers.some(({ teacherId }) => teacherId === this.rights.personId)
    if (isOwn && isOnlyLent(this.rights, 'class.manage')) throw new LastingGain()
  }

  private async checkTeachers(ids: string[]) {
    const query = Person.query({ client: this.trx }).whereIn('id', ids)
    const allowed = await keepTeachers(query, this.rights)
    if (allowed.length < ids.length) throw new TeacherRefused()
  }

  /**
   * Someone left out stops the day before, or disappears when they had not
   * started. Those who have already finished stay as they are.
   */
  private async writeTeachings(course: Course, { year, current, teachers, former }: Written) {
    const place = await this.describe(course)
    const kept = new Set(teachers.map(({ id }) => id))
    for (const teaching of current) {
      if (kept.has(teaching.id) || this.isOver(teaching)) continue
      if (teaching.startsOn >= this.rights.day) await teaching.delete()
      else await teaching.merge({ endsOn: dayBefore(this.rights.day) }).save()
      await this.note('teaching_ended', teaching, former)
    }
    for (const input of teachers) {
      const teaching = this.findTeaching(current, input)
      const { startsOn = year.startsOn, endsOn = null } = teaching
      teaching.merge({
        courseId: course.id,
        teacherId: input.teacherId,
        startsOn: input.startsOn ?? startsOn,
        endsOn: input.endsOn === undefined ? endsOn : input.endsOn,
      })
      const isNew = !teaching.$isPersisted
      const hasOtherAccess = teaching.$isDirty
      if (input.weeklyMinutes !== undefined) teaching.weeklyMinutes = input.weeklyMinutes
      const isWider = !isSame(place, former) && !this.isOver(teaching)
      if (!teaching.$isDirty && !isWider) continue
      if (teaching.$isDirty) {
        checkInside({ startsOn: teaching.startsOn, endsOn: teaching.endsOn ?? year.endsOn }, year)
      }
      await teaching.useTransaction(this.trx).save()
      if (hasOtherAccess || isWider)
        await this.note(isNew ? 'teaching_given' : 'teaching_changed', teaching, place, year)
    }
  }

  private findTeaching(current: Teaching[], { id, teacherId }: TeachingInput) {
    if (!id) return new Teaching()
    const teaching = current.find((row) => row.id === id)
    if (teaching?.teacherId !== teacherId) throw new ReferenceNotFound()
    return teaching
  }

  private isOver({ endsOn }: Teaching) {
    return endsOn !== null && endsOn < this.rights.day
  }

  /**
   * Names the subject and the groups: this is what a teacher gets.
   */
  private async describe({ id }: Course): Promise<Content> {
    const course = await Course.query({ client: this.trx })
      .where({ id })
      .preload('subject')
      .preload('groups')
      .firstOrFail()
    const names = course.groups.map(({ name }) => name).sort()
    return {
      subjectId: course.subjectId,
      groupIds: course.groups.map((group) => group.id).sort(),
      names: `${course.subject.name} | ${names.join(', ')}`,
    }
  }

  /**
   * Writes the line of a teacher whose pupils change. A colleague decides for
   * one's own family, as for a role.
   */
  private async note(
    kind: 'teaching_given' | 'teaching_changed' | 'teaching_ended',
    { teacherId: personId, startsOn, endsOn }: Teaching,
    { names }: Content,
    year?: SchoolYear
  ) {
    if (personId !== this.rights.personId) {
      await new PersonScope(this.rights, this.trx).refuseFamily(personId)
    }
    const last = endsOn ?? year?.endsOn
    const detail = [names, last ? `${startsOn} / ${last}` : startsOn].join(' | ')
    await new SecurityLog().record({ kind, personId, detail, ...this.author }, this.trx)
  }
}
