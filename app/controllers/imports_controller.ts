import type { HttpContext } from '@adonisjs/core/http'
import { PreviewOfColleague } from '#exceptions/import_exceptions'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Import from '#models/import'
import ImportItem from '#models/import_item'
import ImportDrafts, { describeFile } from '#services/import/import_drafts'
import { describeName } from '#services/names'
import { changeStructure } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { importItemsValidator, newImportValidator } from '#validators/import'

const LOGGED = { action: 'import.run', kind: 'import' } as const
const SHOWN = 50
const PER_PAGE = 50

const describe = (row: Import) => ({
  id: row.id,
  yearId: row.schoolYearId,
  state: row.state,
  failure: row.failure,
  counts: row.counts ?? [],
  author: describeName(row.author),
  createdAt: row.createdAt.toUTC().toISO()!,
  expiresAt: row.expiresAt.toUTC().toISO()!,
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

  /**
   * The preview, page by page and in the order of the files. It leaves out the
   * family of whoever asked for it: a colleague needs their own.
   */
  async items({ request, accessed, signedIn }: HttpContext) {
    const { params, page = 1, ...filters } = await request.validateUsing(importItemsValidator)
    const found = await Import.query().where({ id: params.id }).first()
    if (!found) throw new StructureNotFound()
    const { personId } = signedIn.account
    if (found.checkerId && found.checkerId !== personId) throw new PreviewOfColleague()
    const query = ImportItem.query().where({ importId: found.id, ...filters })
    const items = await query.orderBy('position').paginate(page, PER_PAGE)
    accessed({ kind: 'import', id: found.id }, signedIn.rights.of('import.run'))
    return {
      total: items.total,
      items: items.all().map((item) => ({
        id: item.id,
        key: item.key,
        subject: item.subject,
        action: item.action,
        reason: item.reason,
        fileId: item.fileId,
        line: item.line,
        label: item.label,
        values: item.values,
      })),
    }
  }

  async check(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        await new ImportDrafts(trx).check(params.id, ctx.signedIn.account.personId)
        return { id: params.id }
      },
      StructureNotFound,
      LOGGED
    )
    return null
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
