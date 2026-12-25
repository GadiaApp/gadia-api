import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  ChangedMeanwhile,
  InvalidPeriod,
  NameTaken,
  OutOfYear,
  ReferenceNotFound,
  StructureNotFound,
  YearOver,
} from '#exceptions/structure_exceptions'
import ClosedPeriod from '#models/closed_period'
import SchoolYear from '#models/school_year'
import Term from '#models/term'
import TermPlan from '#models/term_plan'
import { today } from '#services/calendar'
import { lockRow } from '#services/structure_change'

const LONGEST_YEAR = { months: 15 }

interface Period {
  startsOn: string
  endsOn: string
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

  async changeYear(id: string, values: Partial<Period & { name: string }>) {
    const year = await this.openYear(id)
    year.merge(values)
    checkYear(year)
    for (const { terms } of await year.related('termPlans').query().preload('terms')) {
      for (const term of terms) checkInside(term, year)
    }
    for (const closure of await year.related('closures').query()) checkInside(closure, year)
    await year.save()
  }

  /**
   * Its terms and closures leave with it. The database refuses while a class
   * belongs to it.
   */
  async removeYear(id: string) {
    const year = await this.openYear(id)
    await year.related('termPlans').query().delete()
    await year.related('closures').query().delete()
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

  async createClosure(yearId: string, values: Period & { name: string }) {
    const year = await this.openYear(yearId)
    checkInside(values, year)
    return ClosedPeriod.create({ ...values, schoolYearId: year.id }, { client: this.client })
  }

  async changeClosure(id: string, values: Partial<Period & { name: string }>) {
    const { row: closure, year } = await this.openPart(ClosedPeriod, id)
    closure.merge(values)
    checkInside(closure, year)
    await closure.save()
  }

  async removePart(model: typeof TermPlan | typeof ClosedPeriod, id: string) {
    const { row } = await this.openPart(model, id)
    await row.delete()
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

    const links = levelIds.map((id) => [id, { school_year_id: year.id }])
    await plan.related('levels').sync(Object.fromEntries(links), true, this.client)
  }
}
