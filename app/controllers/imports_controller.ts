import type { HttpContext } from '@adonisjs/core/http'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Import from '#models/import'
import ImportDrafts, { describeFile } from '#services/import/import_drafts'
import { describeName } from '#services/names'
import { changeStructure } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { newImportValidator } from '#validators/import'

const LOGGED = { action: 'import.run', kind: 'import' } as const
const SHOWN = 50

const describe = ({ id, schoolYearId, state, author, createdAt, expiresAt }: Import) => ({
  id,
  yearId: schoolYearId,
  state,
  author: describeName(author),
  createdAt: createdAt.toUTC().toISO()!,
  expiresAt: expiresAt.toUTC().toISO()!,
})

export default class ImportsController {
  /**
   * The last imports, without what they held
   */
  async index({ accessed, signedIn }: HttpContext) {
    const imports = await Import.query()
      .preload('author')
      .orderBy('createdAt', 'desc')
      .orderBy('id')
      .limit(SHOWN)
    accessed({ kind: 'import', id: null }, signedIn.rights.of('import.run'))
    return imports.map(describe)
  }

  async show({ request, accessed, signedIn }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const found = await Import.query()
      .where('id', params.id)
      .preload('author')
      .preload('files', (files) =>
        files
          .select('id', 'importId', 'name', 'kind', 'rowCount', 'headers', 'examples', 'columns')
          .orderBy('createdAt')
          .orderBy('id')
      )
      .first()
    if (!found) throw new StructureNotFound()
    accessed({ kind: 'import', id: found.id }, signedIn.rights.of('import.run'))
    return { ...describe(found), files: found.files.map(describeFile) }
  }

  async create(ctx: HttpContext) {
    const { yearId } = await ctx.request.validateUsing(newImportValidator)
    const { personId } = ctx.signedIn.account
    return changeStructure(
      ctx,
      async (trx) => {
        const { id } = await new ImportDrafts(trx).open(yearId, personId)
        return { id }
      },
      StructureNotFound,
      LOGGED
    )
  }

  async cancel(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        await new ImportDrafts(trx).cancel(params.id)
        return { id: params.id }
      },
      StructureNotFound,
      LOGGED
    )
    return null
  }
}
