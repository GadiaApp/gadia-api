import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { FileEmpty, FileTooLarge } from '#exceptions/import_exceptions'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import type ImportFile from '#models/import_file'
import { type ImportKind, templateOf } from '#services/import/columns'
import ImportDrafts, { describeFile } from '#services/import/import_drafts'
import OfficialDrafts, { readOfficialUpload } from '#services/import/official/official_drafts'
import { changeStructure } from '#services/structure_change'
import { readUpload } from '#services/upload'
import { idValidator } from '#validators/id'
import {
  importColumnsValidator,
  importFileValidator,
  importTemplateValidator,
} from '#validators/import'

const MAX_BYTES = 5 * 1024 * 1024
const MAX_OFFICIAL_BYTES = 20 * 1024 * 1024
const LONGEST_NAME = 200

const TEMPLATE_NAMES: Record<ImportKind, string> = {
  groups: 'classes-et-groupes',
  pupils: 'eleves',
  guardians: 'responsables',
  teachers: 'professeurs',
  memberships: 'inscriptions-aux-groupes',
  choices: 'voeux-et-options',
  courses: 'enseignements',
  rooms: 'salles',
  lessons: 'emploi-du-temps',
}

/**
 * Only shown on the screen: the server never uses it as a path.
 */
const cleanName = (name: string) =>
  name
    .replaceAll(/\p{Cc}/gu, '')
    .slice(0, LONGEST_NAME)
    .toWellFormed()

export default class ImportFilesController {
  async add(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { name, content } = await readUpload(ctx, 'file', MAX_BYTES, FileTooLarge)
    if (content.length === 0) throw new FileEmpty()
    const file = await this.change(ctx, params.id, (drafts) =>
      drafts.addFile(params.id, ctx.signedIn.account.personId, cleanName(name), content)
    )
    return describeFile(file, ctx.signedIn.account.personId)
  }

  /**
   * One file, or an archive of several
   */
  async addOfficial(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const upload = await readUpload(ctx, 'file', MAX_OFFICIAL_BYTES, FileTooLarge)
    if (upload.content.length === 0) throw new FileEmpty()
    const files = await readOfficialUpload(upload)
    const named = files.map((file) => ({ ...file, name: cleanName(file.name) }))
    await this.change(ctx, params.id, (_, trx) =>
      new OfficialDrafts(trx).addFiles(params.id, ctx.signedIn.account.personId, named)
    )
    return named.map(({ kind, name, count }) => ({ kind, name, rowCount: count }))
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(importFileValidator)
    await this.change(ctx, params.id, (drafts) => drafts.removeFile(params.id, params.fileId))
    return null
  }

  async chooseColumns(ctx: HttpContext) {
    const { params, kind, columns } = await ctx.request.validateUsing(importColumnsValidator)
    const file: ImportFile = await this.change(ctx, params.id, (drafts) =>
      drafts.chooseColumns(params.id, params.fileId, kind, columns)
    )
    return describeFile(file, ctx.signedIn.account.personId)
  }

  async showTemplate({ request, response }: HttpContext) {
    const { params } = await request.validateUsing(importTemplateValidator)
    response.header('Content-Type', 'text/csv; charset=utf-8')
    response.header(
      'Content-Disposition',
      `attachment; filename="${TEMPLATE_NAMES[params.kind]}.csv"`
    )
    response.send(templateOf(params.kind))
  }

  /**
   * The line in the log is about the import, not about one of its files.
   */
  private async change<Result>(
    ctx: HttpContext,
    id: string,
    write: (drafts: ImportDrafts, trx: TransactionClientContract) => Promise<Result>
  ): Promise<Result> {
    const change = async (trx: TransactionClientContract) => ({
      id,
      written: await write(new ImportDrafts(trx), trx),
    })
    const logged = { action: 'import.run', kind: 'import', id } as const
    const { written } = await changeStructure(ctx, change, StructureNotFound, logged)
    return written
  }
}
