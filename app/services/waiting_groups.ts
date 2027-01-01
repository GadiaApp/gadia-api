import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

/**
 * Takes pupils who now have a class out of the groups where they waited for one. A waiting group
 * that is empty has no use.
 */
export async function leaveWaiting(
  schoolYearId: string,
  pupilIds: string[],
  trx: TransactionClientContract
) {
  const waiting = () =>
    trx.from('groups').where({ school_year_id: schoolYearId, is_waiting: true }).select('id')
  const left = await trx
    .from('enrolments')
    .whereIn('group_id', waiting())
    .whereIn('pupil_id', pupilIds)
    .delete()
  if (Number(left) === 0) return
  await trx
    .from('groups')
    .where({ school_year_id: schoolYearId, is_waiting: true })
    .whereNotIn('id', trx.from('enrolments').select('group_id'))
    .whereNotIn('id', trx.from('course_groups').select('group_id'))
    .delete()
}
