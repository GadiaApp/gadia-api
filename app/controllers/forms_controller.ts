import type { HttpContext } from '@adonisjs/core/http'
import type { Target } from '#contracts/logs'
import Form from '#models/form'
import FormSheet from '#models/form_sheet'
import { ClassNotFollowed, NothingToPrint } from '#exceptions/form_exceptions'
import { changePeople } from '#services/managed_change'
import {
  addForm,
  changeForm,
  listSheets,
  makeSheets,
  previewForm,
  printForm,
  readForm,
  readForms,
  removeForm,
} from '#services/paper_forms/forms'
import type { Rights } from '#services/rights_service'
import { changeStructure } from '#services/structure_change'
import { withUploadSlot } from '#services/upload_slots'
import {
  formFileValidator,
  formPreviewValidator,
  formSheetsValidator,
  formValidator,
  newFormValidator,
} from '#validators/forms'
import { idValidator } from '#validators/id'

const LIST = { kind: 'list', id: null } as const
const LOGGED = { action: 'form.manage', kind: 'structure' } as const

/**
 * Forms on paper, by which the pupils choose their subjects for the next year
 */
export default class FormsController {
  async index({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    accessed(LIST, rights.of('form.manage'))
    return readForms(params.id, rights)
  }

  async show({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    accessed(LIST, rights.of('form.manage'))
    return readForm(params.id, rights)
  }

  async create(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(newFormValidator)
    const { personId } = ctx.signedIn.rights
    const write = (trx: Parameters<typeof addForm>[3]) => addForm(params.id, input, personId, trx)
    const { id } = await changeStructure(ctx, write, undefined, LOGGED)
    return { id }
  }

  async update(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(formValidator)
    await changeStructure(
      ctx,
      (trx) => changeForm(params.id, input, ctx.signedIn.rights, trx),
      undefined,
      LOGGED
    )
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(
      ctx,
      (trx) => removeForm(params.id, ctx.signedIn.rights, trx),
      undefined,
      LOGGED
    )
    return null
  }

  /**
   * The sheet of an invented pupil, while somebody writes the form
   */
  async preview(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(formPreviewValidator)
    ctx.showsNobody()
    const { personId } = ctx.signedIn.rights
    return withUploadSlot(personId, () => previewForm(params.id, input))
  }

  async makeSheets(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(formSheetsValidator)
    await makeSheets(
      params.id,
      input,
      ctx.signedIn.rights,
      (write) => changePeople(ctx, write),
      (trx) => (target, grants) => ctx.changed(trx, target, grants)
    ).catch((error: unknown) => {
      if (error instanceof ClassNotFollowed) ctx.accessed({ kind: 'group', id: error.classId }, [])
      throw error
    })
    return null
  }

  async printAll(ctx: HttpContext) {
    const { params, classId } = await ctx.request.validateUsing(formFileValidator)
    const { rights } = ctx.signedIn
    const target = classId ? ({ kind: 'group', id: classId } as const) : LIST
    const form = await Form.find(params.id)
    const sheets = form ? await listSheets(form, rights) : []
    const kept = sheets.filter(({ group }) => !classId || group?.id === classId)
    await this.print(ctx, form, kept, target)
  }

  /**
   * One sheet again, for a pupil who has lost it. It keeps its number.
   */
  async printOne(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const known = await FormSheet.query().where('id', params.id).preload('form').first()
    const sheets = known ? await listSheets(known.form, ctx.signedIn.rights) : []
    const kept = sheets.filter(({ sheet }) => sheet.id === params.id)
    const target = { kind: 'pupil', id: known?.pupilId ?? null } as const
    await this.print(ctx, known?.form ?? null, kept, target)
  }

  /**
   * The line in the log comes first: it tells who asked, whether the file can be made or not.
   */
  private async print(
    ctx: HttpContext,
    form: Form | null,
    kept: Awaited<ReturnType<typeof listSheets>>,
    target: Target
  ) {
    const { rights } = ctx.signedIn
    const ids = kept.map(({ sheet }) => sheet.pupilId)
    ctx.accessed(target, await this.explain(rights, ids, target), ids.length)
    if (!form) throw new NothingToPrint()
    this.send(ctx, await withUploadSlot(rights.personId, () => printForm(form, kept)))
  }

  /**
   * A form without any sheet is no secret: only what is out of reach is refused
   */
  private async explain(rights: Rights, pupilIds: string[], { kind, id }: Target) {
    if (pupilIds.length > 0) return rights.explainAll('form.manage', pupilIds)
    if (kind === 'list') return rights.of('form.manage')
    const grant = kind === 'group' && id && (await rights.explainGroup('form.manage', id, true))
    return grant ? [grant] : []
  }

  private send({ response }: HttpContext, pdf: Buffer) {
    response.header('Content-Type', 'application/pdf')
    response.header('Content-Disposition', 'attachment; filename="questionnaires.pdf"')
    response.header('Cache-Control', 'private, no-store')
    response.header('X-Content-Type-Options', 'nosniff')
    response.send(pdf)
  }
}
