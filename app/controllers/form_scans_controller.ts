import type { HttpContext } from '@adonisjs/core/http'
import { FileEmpty } from '#exceptions/import_exceptions'
import { ScanTooLarge, SheetNotFound } from '#exceptions/form_exceptions'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import { changePeople } from '#services/managed_change'
import { openPicture, readScans, readSheet } from '#services/paper_forms/form_pages'
import { MOST_SCAN_BYTES } from '#services/paper_forms/read_scan'
import { saveChoices } from '#services/paper_forms/save_choices'
import { addScan, retryScan } from '#services/paper_forms/scans'
import { attachPage, closeForm, decideSheet, detachPage } from '#services/paper_forms/sheet_answers'
import { changeStructure } from '#services/structure_change'
import { receiveFile } from '#services/upload'
import { withUploadSlot } from '#services/upload_slots'
import { choicesSavingValidator, pageLinkValidator, sheetAnswerValidator } from '#validators/forms'
import { idValidator } from '#validators/id'

const LOGGED = { action: 'form.manage', kind: 'structure' } as const
const LONGEST_NAME = 200

/**
 * Only shown on the screen: the server never uses it as a path
 */
const cleanName = (name: string) =>
  name
    .replaceAll(/\p{Cc}/gu, '')
    .slice(0, LONGEST_NAME)
    .toWellFormed()

/**
 * The sheets that come back: their scans, what a person decides, and the choices that they give
 */
export default class FormScansController {
  /**
   * The page asks for it again while a scan is being read: one line in the log is enough
   */
  async index({ request, signedIn: { rights }, watched }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    watched({ kind: 'list', id: null }, rights.of('form.manage'))
    return readScans(params.id, rights)
  }

  async create(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { personId } = ctx.signedIn.rights
    const { id } = await withUploadSlot(personId, () =>
      receiveFile(ctx, 'file', MOST_SCAN_BYTES, ScanTooLarge, async ({ name, path, size }) => {
        if (size === 0) throw new FileEmpty()
        const file = { name: cleanName(name), path }
        return changeStructure(
          ctx,
          (trx) => addScan(params.id, file, personId, trx),
          undefined,
          LOGGED
        )
      })
    )
    return { id }
  }

  async retry(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(ctx, (trx) => retryScan(params.id, trx), undefined, LOGGED)
    return null
  }

  async picture(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { pupilId, grants, picture } = await openPicture(params.id, ctx.signedIn.rights)
    const target = pupilId ? ({ kind: 'pupil_document', id: pupilId } as const) : null
    ctx.accessed(target ?? { kind: 'list', id: null }, grants)
    if (!picture) throw new StructureNotFound()
    const { response } = ctx
    response.header('Content-Type', 'image/png')
    response.header('Cache-Control', 'private, no-store')
    response.header('X-Content-Type-Options', 'nosniff')
    response.stream(picture)
  }

  async attach(ctx: HttpContext) {
    const { params, short } = await ctx.request.validateUsing(pageLinkValidator)
    return changePeople(ctx, (trx) =>
      attachPage(params.id, short, ctx.signedIn.rights, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
    ).catch((error: unknown) => {
      if (error instanceof SheetNotFound) ctx.accessed({ kind: 'list', id: null }, [])
      throw error
    })
  }

  async detach(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changePeople(ctx, (trx) =>
      detachPage(params.id, ctx.signedIn.rights, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
    )
    return null
  }

  async show(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { pupilId, grant, content } = await readSheet(params.id, ctx.signedIn.rights)
    ctx.accessed({ kind: 'pupil', id: pupilId }, grant ? [grant] : [])
    if (!content) throw new StructureNotFound()
    return content
  }

  async decide(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(sheetAnswerValidator)
    await changePeople(ctx, (trx) =>
      decideSheet(params.id, input, ctx.signedIn.rights, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
    )
    return null
  }

  async save(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(choicesSavingValidator)
    return changePeople(ctx, async (trx) => {
      const { rights } = ctx.signedIn
      const saved = await saveChoices(params.id, input, rights, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
      if (saved.savedCount === 0)
        await ctx.changed(trx, { kind: 'structure', id: params.id }, rights.of('form.manage'))
      return saved
    })
  }

  async close(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { rights } = ctx.signedIn
    await changeStructure(ctx, (trx) => closeForm(params.id, rights, trx), undefined, LOGGED)
    return null
  }
}
