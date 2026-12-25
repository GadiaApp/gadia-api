import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import {
  ChangedMeanwhile,
  OwnTeaching,
  ReferenceNotFound,
  StructureNotFound,
  TeacherRefused,
} from '#exceptions/structure_exceptions'
import Course from '#models/course'
import Person from '#models/person'
import type SchoolYear from '#models/school_year'
import Subject from '#models/subject'
import Teaching from '#models/teaching'
import { dayBefore } from '#services/calendar'
import type { Rights } from '#services/rights_service'
import { workersAmong } from '#services/role_service'
import { checkInside, lockOpenYear } from '#services/school_calendar'
import SecurityLog from '#services/security_log'
import { lockRow } from '#services/structure_change'
import { keepTeachers } from '#services/teacher_choice'
import { restartAccount } from '#services/worker_account'

interface TeachingInput {
  id?: string
  teacherId: string
  startsOn?: string
  endsOn?: string | null
}

export interface CourseInput {
  subjectId: string
  groupIds: string[]
  weeklyMinutes: number | null
  teachers: TeachingInput[]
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
      { schoolYearId: year.id, subjectId: input.subjectId, weeklyMinutes: input.weeklyMinutes },
      { client: this.trx }
    )
    await this.fill(course, year, input)
    return course
  }

  async change(id: string, version: number, input: CourseInput) {
    const { course, year } = await this.open(id)
    if (course.version !== version) throw new ChangedMeanwhile()
    const { subjectId, weeklyMinutes } = input
    await course.merge({ subjectId, weeklyMinutes, version: version + 1 }).save()
    await this.fill(course, year, input)
  }

  async remove(id: string) {
    const { course } = await this.open(id)
    const subject = await this.subjectOf(course)
    for (const teaching of await course.related('teachings').query()) {
      if (!this.isOver(teaching)) await this.log('teaching_ended', teaching.teacherId, subject)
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
    await course.merge({ changedBy: this.author.actorId }).save()
    const links = groupIds.map((id) => [id, { school_year_id: year.id }])
    await course.related('groups').sync(Object.fromEntries(links), true, this.trx)

    const teacherIds = [...new Set(teachers.map(({ teacherId }) => teacherId))]
    await Person.query({ client: this.trx }).whereIn('id', teacherIds).orderBy('id').forUpdate()
    const workers = await workersAmong(teacherIds, this.rights.day, this.trx)
    await this.checkTeachers(teacherIds.filter((id) => !workers.has(id)))
    await this.writeTeachings(course, year, current, teachers)

    const now = await workersAmong(teacherIds, this.rights.day, this.trx)
    const starting = teacherIds.filter((id) => now.has(id) && !workers.has(id))
    if (starting.length > 0) await this.confirm()
    for (const id of starting) await restartAccount(id, this.trx)
  }

  /**
   * With a lent right only, somebody would keep the pupils after the loan.
   */
  private refuseOwnGain(teachers: { teacherId: string }[]) {
    const isOnlyLent = this.rights.of('class.manage').every(({ lentBy }) => lentBy !== null)
    const isOwn = teachers.some(({ teacherId }) => teacherId === this.rights.personId)
    if (isOnlyLent && isOwn) throw new OwnTeaching()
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
  private async writeTeachings(
    course: Course,
    year: SchoolYear,
    current: Teaching[],
    teachers: TeachingInput[]
  ) {
    const subject = await this.subjectOf(course)
    const kept = new Set(teachers.map(({ id }) => id))
    for (const teaching of current) {
      if (kept.has(teaching.id) || this.isOver(teaching)) continue
      if (teaching.startsOn >= this.rights.day) await teaching.delete()
      else await teaching.merge({ endsOn: dayBefore(this.rights.day) }).save()
      await this.log('teaching_ended', teaching.teacherId, subject)
    }
    for (const { id, teacherId, startsOn = year.startsOn, endsOn = null } of teachers) {
      checkInside({ startsOn, endsOn: endsOn ?? year.endsOn }, year)
      const teaching = id ? current.find((row) => row.id === id) : new Teaching()
      if (!teaching || (id && teaching.teacherId !== teacherId)) throw new ReferenceNotFound()
      teaching.useTransaction(this.trx)
      teaching.merge({ courseId: course.id, teacherId, startsOn, endsOn })
      if (!teaching.$isDirty) continue
      await teaching.save()
      await this.log('teaching_given', teacherId, subject)
    }
  }

  private isOver({ endsOn }: Teaching) {
    return endsOn !== null && endsOn < this.rights.day
  }

  private async subjectOf({ subjectId }: Course) {
    const { name } = await Subject.findOrFail(subjectId, { client: this.trx })
    return name
  }

  private log(kind: 'teaching_given' | 'teaching_ended', personId: string, detail: string) {
    return new SecurityLog().record({ kind, personId, detail, ...this.author }, this.trx)
  }
}
