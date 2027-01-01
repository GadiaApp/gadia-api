import type { HttpContext } from '@adonisjs/core/http'
import { RightMissing } from '#exceptions/rights_exceptions'
import { InUse, ReferenceNotFound } from '#exceptions/structure_exceptions'
import { changeStructure } from '#services/structure_change'
import YearCopy from '#services/year_copy'
import { readPreparation } from '#services/year_preparation'
import { resetYear } from '#services/year_reset'
import { idValidator } from '#validators/id'
import { yearCopyValidator, yearResetValidator } from '#validators/structure'

/**
 * Prepares a year while another one goes on. Nothing changes for the pupils and
 * the teachers before its first day.
 */
export default class NextYearController {
  async copy(ctx: HttpContext) {
    const { params, fromId, withCourses } = await ctx.request.validateUsing(yearCopyValidator)
    const authorId = ctx.signedIn.account.personId
    const { groups, courses } = await changeStructure(
      ctx,
      async (trx) => ({
        id: null,
        ...(await new YearCopy(authorId, trx).copy(params.id, fromId, withCourses)),
      }),
      ReferenceNotFound,
      { action: 'class.manage', kind: 'structure' }
    )
    return { groups, courses }
  }

  /**
   * It also erases what somebody who only borrows the classes cannot see
   */
  async reset(ctx: HttpContext) {
    const { params, keepsWishes } = await ctx.request.validateUsing(yearResetValidator)
    if (!ctx.signedIn.rights.can('placement.prepare')) throw new RightMissing()
    const { groups, courses } = await changeStructure(
      ctx,
      async (trx) => ({ id: params.id, ...(await resetYear(params.id, keepsWishes, trx)) }),
      InUse,
      { action: 'class.manage', kind: 'structure' }
    )
    return { groups, courses }
  }

  async preparation({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    accessed({ kind: 'list', id: null }, rights.of('class.manage'))
    return readPreparation(params.id, rights)
  }
}
