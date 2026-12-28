import type { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'
import Absence from '#models/absence'
import AbsenceReason from '#models/absence_reason'
import AbsenceStatement from '#models/absence_statement'
import { changeStructure, lockRow } from '#services/structure_change'
import { absenceReasonChangeValidator, newAbsenceReasonValidator } from '#validators/absences'
import { idValidator } from '#validators/id'

const LOGGED = { action: 'attendance.settings', kind: 'setting' } as const

/**
 * Why a pupil can be away, in the words of the school
 */
export default class AbsenceReasonsController {
  async index({ showsNobody }: HttpContext) {
    showsNobody()
    const rows = await AbsenceReason.query().orderBy('position').orderBy('name')
    return {
      reasons: rows.map(
        ({ id, name, isValid, isCounted, isHealth, isShownToFamily, withdrawnAt }) => ({
          ...{ id, name, isValid, isCounted, isHealth, isShownToFamily },
          isWithdrawn: withdrawnAt !== null,
        })
      ),
    }
  }

  async create(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newAbsenceReasonValidator)
    return changeStructure(
      ctx,
      async (trx) => {
        const last = await AbsenceReason.query({ client: trx }).orderBy('position', 'desc').first()
        const position = last ? last.position + 1 : 0
        const { id } = await AbsenceReason.create({ ...values, position }, { client: trx })
        return { id }
      },
      undefined,
      LOGGED
    )
  }

  async update(ctx: HttpContext) {
    const { params, isWithdrawn, ...values } = await ctx.request.validateUsing(
      absenceReasonChangeValidator
    )
    await changeStructure(
      ctx,
      async (trx) => {
        const row = await lockRow(AbsenceReason, params.id, trx)
        if (isWithdrawn !== undefined)
          row.withdrawnAt = isWithdrawn ? (row.withdrawnAt ?? DateTime.now()) : null
        await row.merge(values).save()
        return { id: row.id }
      },
      undefined,
      { ...LOGGED, id: params.id }
    )
    return null
  }

  /**
   * One that an absence or a family has is only withdrawn
   */
  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        const row = await lockRow(AbsenceReason, params.id, trx)
        const used =
          (await Absence.query({ client: trx }).where('reasonId', row.id).first()) ??
          (await AbsenceStatement.query({ client: trx }).where('reasonId', row.id).first())
        if (used) await row.merge({ withdrawnAt: row.withdrawnAt ?? DateTime.now() }).save()
        else await row.delete()
        return { id: row.id }
      },
      undefined,
      { ...LOGGED, id: params.id }
    )
    return null
  }
}
