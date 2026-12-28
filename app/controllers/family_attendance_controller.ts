import type { HttpContext } from '@adonisjs/core/http'
import limiter from '@adonisjs/limiter/services/main'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import {
  DocumentKindRefused,
  DocumentTooLarge,
  StatementNotFound,
} from '#exceptions/attendance_exceptions'
import { TooManyAttempts } from '#exceptions/sign_in_exceptions'
import AbsenceReason from '#models/absence_reason'
import AbsenceStatement from '#models/absence_statement'
import FamilyStatements from '#services/absences/family_statements'
import { openDocument } from '#services/absences/statement_document'
import { readFamilyBoard } from '#services/attendance/family_board'
import { changeStructure } from '#services/structure_change'
import { documentTypeOf } from '#services/document_kind'
import FileService from '#services/file_service'
import { readUpload } from '#services/upload'
import { withUploadSlot } from '#services/upload_slots'
import { statementValidator } from '#validators/absences'
import { idValidator } from '#validators/id'

const MOST_DOCUMENT_BYTES = 10 * 1024 * 1024
const WRITINGS = { requests: 40, duration: '1 day' }

/**
 * A document stays on the disk for some days, even after its message is withdrawn
 */
const DOCUMENTS = { requests: 10, duration: '7 days' }

/**
 * Absences as a family sees them
 */
export default class FamilyAttendanceController {
  async index({ signedIn, accessed }: HttpContext) {
    const { content, grants } = await readFamilyBoard(signedIn.rights, db.connection())
    accessed({ kind: 'list', id: null }, grants)
    return content
  }

  /**
   * The reasons that a guardian can choose. Nobody would choose one that is not valid.
   */
  async reasons({ showsNobody }: HttpContext) {
    showsNobody()
    const rows = await AbsenceReason.query()
      .where({ isShownToFamily: true, isValid: true })
      .whereNull('withdrawnAt')
      .orderBy('position')
      .orderBy('name')
    return { reasons: rows.map(({ id, name }) => ({ id, name })) }
  }

  async create(ctx: HttpContext) {
    const { params, ...said } = await ctx.request.validateUsing(statementValidator)
    await this.count(ctx, 'statement', WRITINGS)
    let id = ''
    await this.change(ctx, params.id, async (statements) => {
      const added = await statements.add(params.id, said)
      id = added.id
      return { pupilId: params.id, grant: added.grant }
    })
    return { id }
  }

  async withdraw(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await this.change(
      ctx,
      null,
      (statements) => statements.withdraw(params.id),
      'withdrawn_message'
    )
    return null
  }

  async attach(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { rights } = ctx.signedIn
    await db.transaction((trx) => new FamilyStatements(rights, trx).checkAttachable(params.id))
    await this.count(ctx, 'document', DOCUMENTS)
    await withUploadSlot(rights.personId, async () => {
      const { content } = await readUpload(ctx, 'file', MOST_DOCUMENT_BYTES, DocumentTooLarge)
      const contentType = documentTypeOf(content)
      if (!contentType) throw new DocumentKindRefused()
      const file = await new FileService().prepare(content, { name: 'statement', contentType })
      await this.change(
        ctx,
        null,
        (statements) => statements.attach(params.id, file.id),
        'pupil_document'
      )
    })
    return null
  }

  /**
   * Only the author opens it, as long as they keep their access
   */
  async document(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { rights } = ctx.signedIn
    const row = await AbsenceStatement.query()
      .where({ id: params.id, authorId: rights.personId })
      .first()
    const grant = row && (await rights.explain('absence.justify', row.pupilId))
    ctx.accessed({ kind: 'pupil_document', id: grant ? row.pupilId : null }, grant ? [grant] : [])
    if (!grant) throw new StatementNotFound()
    ctx.response.stream(await openDocument(ctx, row))
  }

  private async count(
    { signedIn }: HttpContext,
    what: string,
    limits: { requests: number; duration: string }
  ) {
    const writings = limiter.use(limits)
    const key = `absence_${what}_${signedIn.rights.personId}`
    const { consumed, limit } = await writings.increment(key)
    if (consumed > limit) throw new TooManyAttempts(await writings.availableIn(key))
  }

  private async change(
    ctx: HttpContext,
    pupilId: string | null,
    write: (statements: FamilyStatements) => Promise<{ pupilId: string; grant: Grant }>,
    kind: Target['kind'] = 'pupil'
  ) {
    let used: Grant[] = []
    await changeStructure(
      ctx,
      async (trx: TransactionClientContract) => {
        const done = await write(new FamilyStatements(ctx.signedIn.rights, trx))
        used = [done.grant]
        return { id: done.pupilId }
      },
      undefined,
      { action: 'absence.justify', kind, id: pupilId ?? undefined, grants: () => used }
    )
  }
}
