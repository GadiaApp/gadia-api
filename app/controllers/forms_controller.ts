import type { HttpContext } from '@adonisjs/core/http'
import FormSheet from '#models/form_sheet'
import { NothingToPrint } from '#exceptions/form_exceptions'
import { changePeople } from '#services/managed_change'
import {
  addForm,
  changeForm,
  makeSheets,
  previewForm,
  printForm,
  readForm,
  readForms,
  removeForm,
} from '#services/paper_forms/forms'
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
    await changeStructure(ctx, (trx) => changeForm(params.id, input, trx), undefined, LOGGED)
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(ctx, (trx) => removeForm(params.id, trx), undefined, LOGGED)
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
    )
    return null
  }

  async printAll(ctx: HttpContext) {
    const { params, classId } = await ctx.request.validateUsing(formFileValidator)
    await this.print(ctx, params.id, (sheet) => !classId || sheet.classId === classId)
  }

  /**
   * One sheet again, for a pupil who has lost it. It keeps its number.
   */
  async printOne(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const sheet = await FormSheet.find(params.id)
    await this.print(ctx, sheet?.formId, ({ id }) => id === params.id)
  }

  private async print(
    ctx: HttpContext,
    formId: string | undefined,
    isKept: Parameters<typeof printForm>[2]
  ) {
    const { rights } = ctx.signedIn
    ctx.accessed(LIST, [])
    if (!formId) throw new NothingToPrint()
    const { pdf, pupilIds } = await withUploadSlot(rights.personId, () =>
      printForm(formId, rights, isKept)
    )
    const grants = await rights.explainAll('form.manage', pupilIds)
    const target = pupilIds.length === 1 ? ({ kind: 'pupil', id: pupilIds[0] } as const) : LIST
    ctx.accessed(target, grants, pupilIds.length)
    this.send(ctx, pdf)
  }

  private send({ response }: HttpContext, pdf: Buffer) {
    response.header('Content-Type', 'application/pdf')
    response.header('Content-Disposition', 'attachment; filename="questionnaires.pdf"')
    response.header('Cache-Control', 'private, no-store')
    response.header('X-Content-Type-Options', 'nosniff')
    response.send(pdf)
  }
}
