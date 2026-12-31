import { DateTime } from 'luxon'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import AbsenceStatement from '#models/absence_statement'
import type Measure from '#models/measure'
import { absencesDuring, renew } from '#services/absences/statement_rules'

const END_OF_DAY = 1440
const TEXT = { school_exclusion: 'Exclusion temporaire', access_ban: 'Mesure conservatoire' }

/**
 * A pupil who cannot come is announced as away: their family is not asked why. The pupil has to be
 * locked.
 */
export async function announceExclusion(
  measure: Measure,
  authorId: string,
  trx: TransactionClientContract
) {
  await forgetExclusion(measure, trx)
  const { type, pupilId, startsOn, endsOn, suspendedUntil, liftedOn } = measure
  if (type !== 'school_exclusion' && type !== 'access_ban') return
  if (!startsOn || !endsOn || (suspendedUntil && !liftedOn)) return
  const period = { startsOn, startMinute: 0, endsOn, endMinute: END_OF_DAY }
  const row = await AbsenceStatement.create(
    {
      ...{ ...period, pupilId, authorId },
      reasonId: null,
      text: TEXT[type],
      isFromSchool: true,
      answeredAt: DateTime.now(),
    },
    { client: trx }
  )
  await measure.merge({ statementId: row.id }).save()
  await renew(await absencesDuring(pupilId, period, trx))
}

/**
 * Finds the absences that come from a decision which the family cannot read yet: their days would
 * tell it.
 */
export async function findHiddenStatements(pupilIds: string[], client: QueryClientContract) {
  const rows = await client
    .from('measures')
    .whereIn('pupil_id', pupilIds)
    .whereNotNull('statement_id')
    .where((query) =>
      query.whereNull('shown_from').orWhere('shown_from', '>', DateTime.now().toJSDate())
    )
    .select('statement_id')
  return new Set(rows.map((row) => row.statement_id as string))
}

export async function forgetExclusion(measure: Measure, trx: TransactionClientContract) {
  if (!measure.statementId) return
  const row = await AbsenceStatement.find(measure.statementId, { client: trx })
  await measure.merge({ statementId: null }).save()
  if (!row) return
  await row.delete()
  await renew(await absencesDuring(row.pupilId, row, trx))
}
