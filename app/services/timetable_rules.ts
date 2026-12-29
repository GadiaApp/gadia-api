import { randomUUID } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  ChangedMeanwhile,
  ReferenceNotFound,
  StructureNotFound,
  TeacherRefused,
} from '#exceptions/structure_exceptions'
import { InvalidRule } from '#exceptions/timetable_exceptions'
import DaySlot from '#models/day_slot'
import Group from '#models/group'
import Lesson from '#models/lesson'
import LoadLimit, { type Audience, type LimitKind } from '#models/load_limit'
import LunchRule from '#models/lunch_rule'
import SchoolYear from '#models/school_year'
import SiteTravel from '#models/site_travel'
import SubjectGap, { type GapKind } from '#models/subject_gap'
import SubjectLimit from '#models/subject_limit'
import Teaching from '#models/teaching'
import Unavailability from '#models/unavailability'
import type { WeekLetter } from '#models/week_kind'
import { bulkInsert } from '#services/bulk_insert'
import DayGrid from '#services/day_grid'
import RulesCopy from '#services/rules_copy'
import { lockOpenYear } from '#services/school_calendar'

export type TargetKind = 'teacher' | 'group' | 'room'

interface HoursInput {
  weekday: number
  startMinute: number
  endMinute: number
  weeks: 'all' | WeekLetter
  isRequired: boolean
}

interface LimitInput {
  kind: LimitKind
  value: number | null
  isRequired: boolean
}

interface SubjectLimitInput {
  subjectId: string
  groupId: string | null
  dayLessons: number | null
  dayMinutes: number | null
  isRequired: boolean
}

interface GapInput {
  subjectId: string
  otherSubjectId: string
  kind: GapKind
  isRequired: boolean
}

interface LunchInput {
  startMinute: number
  endMinute: number
  freeMinutes: number
  isRequired: boolean
}

interface TravelInput {
  siteId: string
  otherSiteId: string
  minutes: number
}

const COLUMNS = { teacher: 'teacherId', group: 'groupId', room: 'roomId' } as const

/**
 * Lists the constraints of a year. They name people by their identifier only.
 */
export async function readRules(schoolYearId: string) {
  const year = await SchoolYear.find(schoolYearId)
  if (!year) throw new StructureNotFound()
  const unavailabilities = await Unavailability.query()
    .where({ schoolYearId })
    .orderBy('weekday')
    .orderBy('startMinute')
    .orderBy('id')
  const limits = await LoadLimit.query().where({ schoolYearId }).orderBy('kind').orderBy('id')
  const subjectLimits = await SubjectLimit.query().where({ schoolYearId }).orderBy('id')
  const gaps = await SubjectGap.query().where({ schoolYearId }).orderBy('id')
  const lunch = await LunchRule.query().where({ schoolYearId }).first()
  const travels = await SiteTravel.query().orderBy('id')
  const longLessons = await listLongLessons(schoolYearId, db.connection())
  return {
    version: year.rulesVersion,
    protectsRecess: year.protectsRecess,
    longLessonCount: longLessons.length,
    unavailabilities: unavailabilities.map((hours) => ({
      teacherId: hours.teacherId,
      groupId: hours.groupId,
      roomId: hours.roomId,
      weekday: hours.weekday,
      startMinute: hours.startMinute,
      endMinute: hours.endMinute,
      weeks: hours.weeks,
      isRequired: hours.isRequired,
    })),
    limits: limits.map(({ audience, teacherId, groupId, kind, value, isRequired }) => ({
      audience,
      teacherId,
      groupId,
      kind,
      value,
      isRequired,
    })),
    subjectLimits: subjectLimits.map(
      ({ subjectId, groupId, dayLessons, dayMinutes, isRequired }) => ({
        subjectId,
        groupId,
        dayLessons,
        dayMinutes,
        isRequired,
      })
    ),
    gaps: gaps.map(({ subjectId, otherSubjectId, kind, isRequired }) => ({
      subjectId,
      otherSubjectId,
      kind,
      isRequired,
    })),
    lunch: lunch && {
      startMinute: lunch.startMinute,
      endMinute: lunch.endMinute,
      freeMinutes: lunch.freeMinutes,
      isRequired: lunch.isRequired,
    },
    travels: travels.map(({ siteId, otherSiteId, minutes }) => ({ siteId, otherSiteId, minutes })),
  }
}

/**
 * The lessons of the drafts that would have no place at all once the recesses are
 * protected.
 */
async function listLongLessons(schoolYearId: string, client: QueryClientContract) {
  const grid = new DayGrid(await DaySlot.query({ client }).where({ schoolYearId }))
  const lessons = await Lesson.query({ client })
    .where({ schoolYearId, canCrossRecess: false })
    .where('slotCount', '>', 1)
    .whereHas('timetable', (timetable) => timetable.where('state', 'draft'))
  return lessons.filter(({ slotCount }) => !grid.fitsBetweenRecesses(slotCount))
}

const withId = <Values extends object>(values: Values) => ({ id: randomUUID(), ...values })

/**
 * Changes the constraints of a year. Each change replaces a whole part, for one
 * or for many targets, and is refused when somebody else changed them before.
 */
export default class TimetableRules {
  private constructor(
    private year: SchoolYear,
    private trx: TransactionClientContract
  ) {}

  /**
   * For a change that touches every year: two of them wait for each other, always
   * in the same order.
   */
  static async lockEveryYear(trx: TransactionClientContract) {
    await SchoolYear.query({ client: trx }).orderBy('id').forUpdate()
  }

  static async open(yearId: string, version: number, trx: TransactionClientContract) {
    const year = await lockOpenYear(yearId, trx)
    if (year.rulesVersion !== version) throw new ChangedMeanwhile()
    await year.merge({ rulesVersion: version + 1 }).save()
    return new TimetableRules(year, trx)
  }

  /**
   * Gives the same hours to every target, in place of those that they had.
   */
  async replaceHours(kind: TargetKind, targetIds: string[], hours: HoursInput[]) {
    if (hours.some(({ startMinute, endMinute }) => endMinute <= startMinute))
      throw new InvalidRule()
    if (kind === 'teacher' && hours.length > 0) await this.checkTeachers(targetIds)
    const column = COLUMNS[kind]
    const { client, schoolYearId } = this.scope()
    await Unavailability.query({ client })
      .where({ schoolYearId })
      .whereIn(column, targetIds)
      .delete()
    const rows = targetIds.flatMap((targetId) =>
      hours.map((values) => withId({ schoolYearId, [column]: targetId, ...values }))
    )
    await bulkInsert(Unavailability, rows, this.trx)
  }

  /**
   * Without any target, these are the values of the school.
   */
  async replaceLimits(audience: Audience, targetIds: string[], limits: LimitInput[]) {
    const isSchool = targetIds.length === 0
    if (isSchool && limits.some(({ value }) => value === null)) throw new InvalidRule()
    if (audience === 'class') await this.checkClasses(targetIds)
    else if (limits.length > 0) await this.checkTeachers(targetIds)

    const column = audience === 'teacher' ? 'teacherId' : 'groupId'
    const { client, schoolYearId } = this.scope()
    const former = LoadLimit.query({ client }).where({ schoolYearId, audience })
    if (isSchool) await former.whereNull(column).delete()
    else await former.whereIn(column, targetIds).delete()
    const rows = (isSchool ? [null] : targetIds).flatMap((targetId) =>
      limits.map((values) => withId({ schoolYearId, audience, [column]: targetId, ...values }))
    )
    await bulkInsert(LoadLimit, rows, this.trx)
  }

  /**
   * "exemptsLongLessons" lets the lessons that fit nowhere else cross a recess: the
   * drafts would otherwise have no solution.
   */
  async protectRecess(protectsRecess: boolean, exemptsLongLessons: boolean) {
    await this.year.merge({ protectsRecess }).save()
    if (!exemptsLongLessons) return
    const lessons = await listLongLessons(this.year.id, this.trx)
    const ids = lessons.map(({ id }) => id)
    await Lesson.query({ client: this.trx }).whereIn('id', ids).increment('version', 1)
    await Lesson.query({ client: this.trx }).whereIn('id', ids).update({ canCrossRecess: true })
  }

  async replaceSubjects(limits: SubjectLimitInput[], gaps: GapInput[]) {
    const isEmpty = ({ groupId, dayLessons, dayMinutes }: SubjectLimitInput) =>
      groupId === null && dayLessons === null && dayMinutes === null
    if (limits.some(isEmpty)) throw new InvalidRule()
    const pairs = limits.map(({ subjectId, groupId }) => `${subjectId} ${groupId}`)
    const links = gaps.map((gap) => `${gap.subjectId} ${gap.otherSubjectId} ${gap.kind}`)
    const isTwice = (keys: string[]) => new Set(keys).size < keys.length
    if (isTwice(pairs) || isTwice(links)) throw new InvalidRule()
    await this.checkClasses(limits.flatMap(({ groupId }) => groupId ?? []))

    const { client, schoolYearId } = this.scope()
    await SubjectLimit.query({ client }).where({ schoolYearId }).delete()
    await SubjectGap.query({ client }).where({ schoolYearId }).delete()
    await bulkInsert(
      SubjectLimit,
      limits.map((limit) => withId({ schoolYearId, ...limit })),
      this.trx
    )
    await bulkInsert(
      SubjectGap,
      gaps.map((gap) => withId({ schoolYearId, ...gap })),
      this.trx
    )
  }

  /**
   * The travels are those of the buildings: they stay the same from year to year.
   * When they change, a page opened for another year has to be read again.
   */
  async replacePlaces(lunch: LunchInput | null, travels: TravelInput[]) {
    if (lunch && lunch.freeMinutes > lunch.endMinute - lunch.startMinute) throw new InvalidRule()
    const rows = travels.map(({ siteId, otherSiteId, minutes }) => {
      const [first, second] = [siteId, otherSiteId].toSorted()
      return withId({ siteId: first, otherSiteId: second, minutes })
    })
    const pairs = new Set(rows.map(({ siteId, otherSiteId }) => `${siteId} ${otherSiteId}`))
    const isLoop = rows.some(({ siteId, otherSiteId }) => siteId === otherSiteId)
    if (isLoop || pairs.size < rows.length) throw new InvalidRule()

    const { client, schoolYearId } = this.scope()
    await LunchRule.query({ client }).where({ schoolYearId }).delete()
    if (lunch) await LunchRule.create({ schoolYearId, ...lunch }, { client })
    const describe = (travel: Pick<SiteTravel, 'siteId' | 'otherSiteId' | 'minutes'>) =>
      [travel.siteId, travel.otherSiteId, travel.minutes].join(' ')
    const former = await SiteTravel.query({ client })
    if (former.map(describe).toSorted().join() === rows.map(describe).toSorted().join()) return
    await SiteTravel.query({ client }).delete()
    await bulkInsert(SiteTravel, rows, this.trx)
    await SchoolYear.query({ client }).whereNot('id', schoolYearId).increment('rules_version', 1)
  }

  /**
   * The travels are those of every year: they are already there.
   */
  async copyFrom(fromId: string) {
    const copy = await RulesCopy.open(this.year.id, fromId, this.trx)
    return copy.run()
  }

  private scope() {
    return { client: this.trx, schoolYearId: this.year.id }
  }

  /**
   * Only somebody who has a course this year has hours to respect. Nothing else
   * is said about anybody. Removing constraints is always possible.
   */
  private async checkTeachers(ids: string[]) {
    const { client, schoolYearId } = this.scope()
    const teachings = await Teaching.query({ client })
      .whereIn('teacherId', ids)
      .whereHas('course', (course) => course.where({ schoolYearId }))
    const known = new Set(teachings.map(({ teacherId }) => teacherId))
    if (ids.some((id) => !known.has(id))) throw new TeacherRefused()
  }

  private async checkClasses(ids: string[]) {
    const wanted = new Set(ids)
    const { client, schoolYearId } = this.scope()
    const classes = await Group.query({ client })
      .where({ schoolYearId, kind: 'class' })
      .whereIn('id', [...wanted])
    if (classes.length < wanted.size) throw new ReferenceNotFound()
  }
}
