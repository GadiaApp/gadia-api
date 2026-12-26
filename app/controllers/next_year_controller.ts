import type { HttpContext } from '@adonisjs/core/http'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import { changeStructure } from '#services/structure_change'
import YearCopy from '#services/year_copy'
import { readPreparation } from '#services/year_preparation'
import { idValidator } from '#validators/id'
import { yearCopyValidator } from '#validators/structure'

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

  async preparation({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    accessed({ kind: 'list', id: null }, rights.of('class.manage'))
    return readPreparation(params.id, rights)
  }
}
