import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  LastingGain,
  ChangedMeanwhile,
  InvalidPeriod,
  NameTaken,
  OutOfYear,
  ReferenceNotFound,
  StructureNotFound,
  YearOver,
} from '#exceptions/structure_exceptions'
import ClosedPeriod, { type ClosureKind } from '#models/closed_period'
import DaySlot from '#models/day_slot'
import SchoolYear from '#models/school_year'
import Term from '#models/term'
import TermPlan from '#models/term_plan'
import WeekKind from '#models/week_kind'
import { today } from '#services/calendar'
import { nextMorning } from '#services/disconnection'
import { syncOccurrences } from '#services/occurrences/sync'
import { lockRow } from '#services/structure_change'
import { listWeeks } from '#services/year_weeks'

const LONGEST_YEAR = { months: 15 }

interface Period {
  startsOn: string
  endsOn: string
}

interface Closure extends Period {
  name: string
  kind: ClosureKind
}

interface TermPlanContent {
  name: string
  levelIds: string[]
  terms: (Period & { id?: string; name: string })[]
}

export type YearState = 'over' | 'current' | 'upcoming'

export function stateOf({ startsOn, endsOn }: Period, day = today()): YearState {
  if (endsOn < day) return 'over'
  return startsOn > day ? 'upcoming' : 'current'
}

export function checkOrder({ startsOn, endsOn }: Period) {
  if (endsOn < startsOn) throw new InvalidPeriod()
}

export function checkInside(period: Period, year: Period) {
  checkOrder(period)
  if (period.startsOn < year.startsOn || period.endsOn > year.endsOn) throw new OutOfYear()
}

function checkYear(year: Period) {
  checkOrder(year)
  const limit = DateTime.fromISO(year.startsOn, { zone: 'utc' }).plus(LONGEST_YEAR).toISODate()!
  if (year.endsOn > limit) throw new InvalidPeriod()
  if (stateOf(year) === 'over') throw new YearOver()
}

/**
 * Locks a year that can still change. Every change of what belongs to a year
 * starts here: two of them follow each other.
 */
export async function lockOpenYear(id: string, client: TransactionClientContract) {
  const year = await lockRow(SchoolYear, id, client)
  if (stateOf(year) === 'over') throw new YearOver()
  return year
}

export const daysOf = ({ startsOn, endsOn }: Period) => `${startsOn} ${endsOn}`

const LINKS = {
  enrolments: 'group_id in (select id from groups where school_year_id = :year)',
  head_teachers: 'group_id in (select id from groups where school_year_id = :year)',
  teachings: 'course_id in (select id from courses where school_year_id = :year)',
  timetables: 'school_year_id = :year',
}

/**
 * Those who were here from the first day, or until the last one, still are when
 * these days change. Someone who came or left in between keeps their dates,
 * which must stay inside the year. Older links outside the year are left alone.
 */
async function moveLinks(year: SchoolYear, former: Period, client: TransactionClientContract) {
  const days = {
    from: former.startsOn,
    until: former.endsOn,
    start: year.startsOn,
    end: year.endsOn,
  }
  for (const [table, isOfYear] of Object.entries(LINKS)) {
    const moved = `
      select id, case when starts_on = :from then :start::date else starts_on end as first,
        case when ends_on = :until then :end::date else ends_on end as last
      from ${table} where ${isOfYear} and starts_on >= :from and (ends_on is null or ends_on <= :until)`
    const bindings: any = { ...days, year: year.id }
    const { rows } = await client.rawQuery(
      `select from (${moved}) m
        where first < :start or first > :end or last > :end or last < first limit 1`,
      bindings
    )
    if (rows.length > 0) throw new OutOfYear()
    await client.rawQuery(
      `update ${table} set starts_on = m.first, ends_on = m.last from (${moved}) m
        where m.id = ${table}.id and (starts_on, ends_on) is distinct from (m.first, m.last)`,
      bindings
    )
  }
}

/**
 * School years, their terms and the days without lessons. Every change locks its
 * year first: two of them follow each other. A year that is over is never
 * changed.
 */
export default class SchoolCalendar {
  constructor(private client: TransactionClientContract) {}

  async createYear(values: Period & { name: string }) {
    checkYear(values)
    return SchoolYear.create(values, { client: this.client })
  }

  /**
   * Teachers see their pupils until the end of the year: its dates do not change
   * with a lent right.
   */
  async changeYear(
    id: string,
    values: Partial<Period & { name: string }>,
    { isLent }: { isLent: boolean }
  ) {
    const year = await this.openYear(id)
    const former = { startsOn: year.startsOn, endsOn: year.endsOn }
    year.merge(values)
    const isMoved = former.startsOn !== year.startsOn || former.endsOn !== year.endsOn
    if (isMoved && isLent) throw new LastingGain(id)
    checkYear(year)
    for (const { terms } of await year.related('termPlans').query().preload('terms')) {
      for (const term of terms) checkInside(term, year)
    }
    for (const closure of await year.related('closures').query()) checkInside(closure, year)
    await year.save()
    if (!isMoved) return
    await moveLinks(year, former, this.client)
    await this.dropWeeksOutside(year)
    await this.sync(year)
  }

  /**
   * Its calendar and its hours leave with it. The database refuses while a class
   * or a timetable belongs to it.
   */
  async removeYear(id: string) {
    const year = await this.openYear(id)
    await year.related('termPlans').query().delete()
    await year.related('closures').query().delete()
    await DaySlot.query({ client: this.client }).where('schoolYearId', id).delete()
    await WeekKind.query({ client: this.client }).where('schoolYearId', id).delete()
    await year.delete()
  }

  async createPlan(yearId: string, content: TermPlanContent) {
    const year = await this.openYear(yearId)
    const { client } = this
    const plan = await TermPlan.create({ schoolYearId: year.id, name: content.name }, { client })
    await this.fillPlan(plan, year, content)
    return plan
  }

  /**
   * Replaces the whole plan. The terms that stay keep their identifier.
   */
  async changePlan(id: string, version: number, content: TermPlanContent) {
    const { row: plan, year } = await this.openPart(TermPlan, id)
    if (plan.version !== version) throw new ChangedMeanwhile()
    await plan.merge({ name: content.name, version: version + 1 }).save()
    await this.fillPlan(plan, year, content)
  }

  async createClosure(yearId: string, values: Closure) {
    const year = await this.openYear(yearId)
    checkInside(values, year)
    const closure = { ...values, schoolYearId: year.id, shownAt: nextMorning() }
    const created = await ClosedPeriod.create(closure, { client: this.client })
    await this.sync(year)
    return created
  }

  /**
   * Leaves out those that the year already has on the same days: adding a
   * calendar twice changes nothing.
   */
  async createClosures(yearId: string, values: Closure[]) {
    const year = await this.openYear(yearId)
    for (const closure of values) checkInside(closure, year)
    const present = await year.related('closures').query()
    const known = new Set(present.map(daysOf))
    const missing = values.filter((closure) => {
      const days = daysOf(closure)
      return !known.has(days) && known.add(days)
    })
    const shownAt = nextMorning()
    await ClosedPeriod.createMany(
      missing.map((closure) => ({ ...closure, schoolYearId: year.id, shownAt })),
      { client: this.client }
    )
    await this.sync(year)
    return missing.length
  }

  async changeClosure(id: string, values: Partial<Closure>) {
    const { row: closure, year } = await this.openPart(ClosedPeriod, id)
    closure.merge(values)
    checkInside(closure, year)
    if (closure.$dirty.startsOn || closure.$dirty.endsOn) closure.shownAt = nextMorning()
    await closure.save()
    await this.sync(year)
  }

  async removePart(model: typeof TermPlan | typeof ClosedPeriod, id: string) {
    const { row, year } = await this.openPart(model, id)
    await row.delete()
    if (row instanceof ClosedPeriod) await this.sync(year)
  }

  /**
   * The real lessons to come follow the calendar.
   */
  private sync(year: SchoolYear) {
    return syncOccurrences(year.id, this.client)
  }

  private async dropWeeksOutside(year: SchoolYear) {
    const mondays = listWeeks(year, [], []).map(({ monday }) => monday)
    await WeekKind.query({ client: this.client })
      .where('schoolYearId', year.id)
      .whereNotIn('monday', mondays)
      .delete()
  }

  private openYear(id: string) {
    return lockOpenYear(id, this.client)
  }

  /**
   * The row is read again once its year is locked: somebody may have changed it
   * during the wait.
   */
  private async openPart<Model extends typeof TermPlan | typeof ClosedPeriod>(
    model: Model,
    id: string
  ) {
    const found = await model.find(id, { client: this.client })
    if (!found) throw new StructureNotFound()
    const year = await this.openYear(found.schoolYearId)
    return { row: await lockRow(model, id, this.client), year }
  }

  /**
   * A level follows one plan at a time: it leaves the former one, whose version
   * goes up so that nobody gives it back without seeing it.
   */
  private async freeLevels(plan: TermPlan, levelIds: string[]) {
    const links = () =>
      this.client
        .from('term_plan_levels')
        .where('school_year_id', plan.schoolYearId)
        .whereNot('term_plan_id', plan.id)
        .whereIn('level_id', levelIds)
    const former = links().select('term_plan_id')
    await TermPlan.query({ client: this.client }).whereIn('id', former).increment('version', 1)
    await links().delete()
  }

  private async fillPlan(plan: TermPlan, year: SchoolYear, { levelIds, terms }: TermPlanContent) {
    for (const term of terms) checkInside(term, year)
    const names = new Set(terms.map(({ name }) => name.toLowerCase()))
    if (names.size < terms.length) throw new NameTaken()

    const former = await plan.related('terms').query()
    const current = new Map(former.map((term) => [term.id, term] as const))
    for (const { id, ...values } of terms) {
      const term = id ? current.get(id) : new Term()
      if (!term) throw new ReferenceNotFound()
      if (id) current.delete(id)
      term.useTransaction(this.client)
      await term.merge({ ...values, termPlanId: plan.id }).save()
    }
    for (const term of current.values()) await term.delete()
    await this.client.rawQuery('set constraints terms_overlap immediate')

    await this.freeLevels(plan, levelIds)
    const links = levelIds.map((id) => [id, { school_year_id: year.id }])
    await plan.related('levels').sync(Object.fromEntries(links), true, this.client)
  }
}
