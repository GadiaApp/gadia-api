import type { HttpContext } from '@adonisjs/core/http'
import { PreviewOfColleague } from '#exceptions/import_exceptions'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Import from '#models/import'
import ImportItem from '#models/import_item'
import SchoolSettings from '#models/school_settings'
import ImportApplication from '#services/import/import_application'
import ImportDecisions, { countWaitingAccesses } from '#services/import/import_decisions'
import ImportDrafts, { describeFile } from '#services/import/import_drafts'
import { describeOfficialFile, listMissing } from '#services/import/official/official_drafts'
import { describeName } from '#services/names'
import { changeStructure } from '#services/structure_change'
import { idValidator } from '#validators/id'
import {
  importApplicationValidator,
  importDecisionsValidator,
  importItemsValidator,
  newImportValidator,
} from '#validators/import'

const LOGGED = { action: 'import.run', kind: 'import' } as const
const SHOWN = 50
const PER_PAGE = 50

const describe = (row: Import) => ({
  id: row.id,
  yearId: row.schoolYearId,
  source: row.source,
  state: row.state,
  failure: row.failure,
  counts: row.counts ?? [],
  openDoubts: row.openDoubts,
  fingerprint: row.fingerprint,
  author: describeName(row.author),
  createdAt: row.createdAt.toUTC().toISO()!,
  expiresAt: row.expiresAt.toUTC().toISO()!,
  appliedAt: row.appliedAt?.toUTC().toISO() ?? null,
  timetableId: row.timetableId,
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
          .select(
            'id',
            'importId',
            'uploaderId',
            'name',
            'kind',
            'rowCount',
            'schoolCode',
            'headers',
            'examples',
            'columns'
          )
          .orderBy('createdAt')
          .orderBy('id')
      )
      .first()
    if (!found) throw new StructureNotFound()
    accessed({ kind: 'import', id: found.id }, signedIn.rights.of('import.run'))
    const isCsv = found.source === 'csv'
    const settings = await SchoolSettings.first()
    return {
      ...describe(found),
      files: isCsv ? found.files.map((file) => describeFile(file, signedIn.account.personId)) : [],
      officialFiles: isCsv ? [] : found.files.map(describeOfficialFile),
      schoolCode: found.files[0]?.schoolCode ?? null,
      isSchoolKnown: Boolean(settings?.officialCode),
      waitingAccesses: await countWaitingAccesses(found.id),
      missing: isCsv ? [] : listMissing(found.files),
    }
  }

  /**
   * Read again and again while a job works. It says nothing of anybody, and
   * leaves no line in the log.
   */
  async state({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const found = await Import.query().where({ id: params.id }).first()
    if (!found) throw new StructureNotFound()
    showsNobody()
    return { state: found.state, failure: found.failure }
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

  async decide(ctx: HttpContext) {
    const { params, ...answers } = await ctx.request.validateUsing(importDecisionsValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        await new ImportDecisions(trx).decide(params.id, ctx.signedIn.account.personId, answers)
        return { id: params.id }
      },
      StructureNotFound,
      LOGGED
    )
    return null
  }

  async apply(ctx: HttpContext) {
    const { params, fingerprint, schoolCode } = await ctx.request.validateUsing(
      importApplicationValidator
    )
    const { personId } = ctx.signedIn.account
    await changeStructure(
      ctx,
      async (trx) => {
        await new ImportApplication(trx).start(params.id, personId, fingerprint, schoolCode)
        return { id: params.id }
      },
      StructureNotFound,
      LOGGED
    )
    return null
  }

  async create(ctx: HttpContext) {
    const { yearId, source } = await ctx.request.validateUsing(newImportValidator)
    const { personId } = ctx.signedIn.account
    return changeStructure(
      ctx,
      async (trx) => {
        const { id } = await new ImportDrafts(trx).open(yearId, personId, source)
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
