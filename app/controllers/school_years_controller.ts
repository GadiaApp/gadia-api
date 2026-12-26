import type { HttpContext } from '@adonisjs/core/http'
import { InUse, StructureNotFound } from '#exceptions/structure_exceptions'
import SchoolYear from '#models/school_year'
import { isOnlyLent } from '#services/lasting_gain'
import { byLabel } from '#services/names'
import SchoolCalendar, { stateOf } from '#services/school_calendar'
import { changeStructure } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { newYearValidator, yearChangeValidator } from '#validators/structure'

interface Named {
  id: string
  name: string
  startsOn: string
  endsOn: string
}

const describePeriod = ({ id, name, startsOn, endsOn }: Named) => ({ id, name, startsOn, endsOn })

const describeYear = (year: SchoolYear) => ({ ...describePeriod(year), state: stateOf(year) })

export default class SchoolYearsController {
  async index() {
    const years = await SchoolYear.query().orderBy('startsOn', 'desc')
    return years.map(describeYear)
  }

  async show({ request }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const year = await SchoolYear.query()
      .where('id', params.id)
      .preload('closures', (closures) => closures.orderBy('startsOn').orderBy('endsOn'))
      .preload('termPlans', (plans) =>
        plans
          .preload('terms', (terms) => terms.orderBy('startsOn'))
          .preload('levels', (levels) => levels.orderBy('position').orderBy('name'))
      )
      .first()
    if (!year) throw new StructureNotFound()
    return {
      ...describeYear(year),
      termPlans: year.termPlans.sort(byLabel).map(({ id, name, version, levels, terms }) => ({
        id,
        name,
        version,
        levelIds: levels.map((level) => level.id),
        terms: terms.map(describePeriod),
      })),
      closures: year.closures.map((closure) => ({
        ...describePeriod(closure),
        kind: closure.kind,
      })),
    }
  }

  async create(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newYearValidator)
    return changeStructure(ctx, async (trx) => {
      const { id } = await new SchoolCalendar(trx).createYear(values)
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(yearChangeValidator)
    const isLent = isOnlyLent(ctx.signedIn.rights, 'structure.manage')
    await changeStructure(ctx, async (trx) => {
      await new SchoolCalendar(trx).changeYear(params.id, values, { isLent })
      return { id: params.id }
    })
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        await new SchoolCalendar(trx).removeYear(params.id)
        return { id: params.id }
      },
      InUse
    )
    return null
  }
}
