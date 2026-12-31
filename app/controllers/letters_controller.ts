import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { Grant } from '#contracts/rights'
import { LetterNotFound } from '#exceptions/letter_exceptions'
import { OwnFamily } from '#exceptions/management_exceptions'
import { MeasureStateRefused } from '#exceptions/record_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import Letter from '#models/letter'
import Measure from '#models/measure'
import { readAbsencesToRemind } from '#services/attendance/to_remind'
import LetterMaker, { openForLetters } from '#services/letters/make_letters'
import { printLetters } from '#services/letters/print'
import SchoolIdentity from '#services/school_identity'
import { changeStructure } from '#services/structure_change'
import { withUploadSlot } from '#services/upload_slots'
import { idValidator } from '#validators/id'
import { letterPreviewValidator, newLettersValidator } from '#validators/letters'

const LIST = { kind: 'list', id: null } as const

/**
 * Letters on paper to the families
 */
export default class LettersController {
  /**
   * The absences that no family has answered for some days after it was warned
   */
  async toRemind({ signedIn, accessed }: HttpContext) {
    const { content, grants } = await readAbsencesToRemind(signedIn.rights, db.connection())
    accessed(LIST, grants)
    return content
  }

  async preview(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(letterPreviewValidator)
    const { content, used } = await db
      .transaction((trx) => new LetterMaker(ctx.signedIn.rights, trx).preview(values))
      .catch((error: unknown) => this.refuse(ctx, error))
    ctx.accessed(LIST, [...new Set(used.values())])
    return content
  }

  /**
   * Leaves one line in the log for each pupil
   */
  async create(ctx: HttpContext) {
    const { recipients, ...values } = await ctx.request.validateUsing(newLettersValidator)
    const { rights } = ctx.signedIn
    let used = new Map<string, Grant>()
    let batchId = ''
    await changeStructure(
      ctx,
      async (trx) => {
        const made = await new LetterMaker(rights, trx).make(values, recipients)
        batchId = made.batchId
        used = made.used
        const [first, ...others] = used.keys()
        for (const id of others) await ctx.changed(trx, { kind: 'pupil', id }, [used.get(id)!])
        return { id: first }
      },
      undefined,
      {
        action: 'attendance.handle',
        kind: 'pupil',
        grants: () => [...used.values()].slice(0, 1),
      }
    )
    return { batchId }
  }

  async print(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await this.send(ctx, await Letter.query().where('id', params.id))
  }

  /**
   * The letters that were made together, in one file
   */
  async printBatch(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const rows = await Letter.query().where('batchId', params.id).orderBy('createdAt').orderBy('id')
    await this.send(ctx, rows)
  }

  private async send(ctx: HttpContext, rows: Letter[]) {
    const { rights } = ctx.signedIn
    const pupilIds = [...new Set(rows.map(({ pupilId }) => pupilId))]
    if (rows.length === 0) this.refuse(ctx, new LetterNotFound())
    const used = await openForLetters(pupilIds, rights).catch((error: unknown) =>
      this.refuse(ctx, error instanceof PupilNotFound ? new LetterNotFound() : error)
    )
    const measureIds = rows.flatMap(({ measureId }) => measureId ?? [])
    const cancelled = await Measure.query().whereIn('id', measureIds).where('state', 'cancelled')
    if (cancelled.length > 0) this.refuse(ctx, new MeasureStateRefused())
    for (const id of pupilIds) ctx.accessed({ kind: 'pupil', id }, [used.get(id)!])

    const content = await withUploadSlot(rights.personId, async () =>
      printLetters(
        rows.map((row) => row.content),
        await this.openLogo()
      )
    )
    const { response } = ctx
    response.header('Content-Type', 'application/pdf')
    response.header('Content-Disposition', 'attachment; filename="courriers.pdf"')
    response.header('Cache-Control', 'private, no-store')
    response.header('X-Content-Type-Options', 'nosniff')
    response.send(content)
  }

  private async openLogo() {
    const identity = new SchoolIdentity()
    const { logoId } = await identity.read()
    return logoId ? identity.openLogo(logoId) : null
  }

  private refuse(ctx: HttpContext, error: unknown): never {
    if (error instanceof OwnFamily) ctx.accessed({ kind: 'pupil', id: error.personId }, [])
    else ctx.accessed(LIST, [])
    throw error
  }
}
