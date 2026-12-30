import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { StatementNotFound } from '#exceptions/attendance_exceptions'
import { AbsenceNotFound } from '#exceptions/day_exceptions'
import { OwnFamily } from '#exceptions/management_exceptions'
import Absence from '#models/absence'
import AbsenceStatement from '#models/absence_statement'
import { openDocument } from '#services/absences/statement_document'
import { describeForSchool, findStatements } from '#services/absences/statement_reader'
import { touches } from '#services/absences/statements'
import SchoolStatements from '#services/absences/school_statements'
import FamilyService from '#services/family_service'
import { changeStructure } from '#services/structure_change'
import { schoolStatementValidator } from '#validators/absences'
import { idValidator } from '#validators/id'

/**
 * What the families have said, for those who handle the absences
 */
export default class AbsenceStatementsController {
  async index(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const absence = await Absence.find(params.id)
    if (!(await this.open(ctx, absence?.pupilId)) || !absence) throw new AbsenceNotFound()
    const days = { from: absence.heldOn, to: absence.heldOn }
    const rows = await findStatements([absence.pupilId], days, db.connection())
      .preload('author')
      .preload('reason')
    return { statements: rows.filter((row) => touches(row, absence)).map(describeForSchool) }
  }

  /**
   * Notes for a family what it has said on the telephone
   */
  async create(ctx: HttpContext) {
    const { params, ...said } = await ctx.request.validateUsing(schoolStatementValidator)
    await this.change(ctx, params.id, async (statements) => ({
      pupilId: params.id,
      grant: await statements.add(params.id, said),
    }))
    return null
  }

  async withdraw(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await this.change(ctx, null, (statements) => statements.withdraw(params.id))
    return null
  }

  private async change(
    ctx: HttpContext,
    pupilId: string | null,
    write: (statements: SchoolStatements) => Promise<{ pupilId: string; grant: Grant }>
  ) {
    let used: Grant[] = []
    await changeStructure(
      ctx,
      async (trx) => {
        const done = await write(new SchoolStatements(ctx.signedIn.rights, trx))
        used = [done.grant]
        return { id: done.pupilId }
      },
      undefined,
      {
        action: 'attendance.handle',
        kind: 'pupil',
        id: pupilId ?? undefined,
        grants: () => used,
      }
    )
  }

  async document(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const row = await AbsenceStatement.find(params.id)
    if (!(await this.open(ctx, row?.pupilId, 'pupil_document')) || !row)
      throw new StatementNotFound()
    ctx.response.stream(await openDocument(ctx, row))
  }

  /**
   * Nobody reads what their own family has written to the school
   */
  private async open(
    ctx: HttpContext,
    pupilId: string | undefined,
    kind: Target['kind'] = 'pupil'
  ) {
    const { rights } = ctx.signedIn
    const grant: Grant | null = pupilId ? await rights.explain('attendance.handle', pupilId) : null
    ctx.accessed({ kind, id: pupilId ?? null }, [])
    if (!grant || !pupilId) return false
    const family = await new FamilyService().relativesOf(rights.personId)
    if (pupilId === rights.personId || family.has(pupilId)) throw new OwnFamily(pupilId)
    ctx.accessed({ kind, id: pupilId }, [grant])
    return true
  }
}
