import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Absence from '#models/absence'
import AbsenceNotice from '#models/absence_notice'
import { isExempted } from '#services/absences/exempted'
import { periodsOf, type LessonOfPupil } from '#services/absences/periods'
import { reconcile, type KnownAbsence } from '#services/absences/reconcile'
import { groupBy } from '#services/group_by'

const NOTED = `
  select a.pupil_id as "pupilId", o.id, o.start_minute as "startMinute",
    o.end_minute as "endMinute", case a.state when 'absent' then 'absent' else 'there' end as mark
  from attendances a
    join roll_calls r on r.id = a.roll_call_id
    join occurrences o on o.id = r.occurrence_id
  where a.pupil_id = any(:pupils) and o.held_on = :day and not o.is_cancelled
    and not (a.state = 'absent' and ${isExempted('a.pupil_id')})
  union all
  select a.pupil_id, c.id, c.start_minute, c.end_minute,
    case when a.is_present then 'there' else 'absent' end
  from study_attendances a join study_calls c on c.id = a.study_call_id
  where a.pupil_id = any(:pupils) and c.held_on = :day`

const describe = (row: Absence, isWarned: boolean): KnownAbsence => {
  const { id, startMinute, endMinute, isOver, isToReview, voidedAt } = row
  const { reasonId, familyState, schoolState, comment, familyMessage, askedAt } = row
  const decision = { reasonId, familyState, schoolState, comment, familyMessage, askedAt }
  return {
    id,
    startMinute,
    endMinute,
    isOver,
    isToReview,
    isVoided: voidedAt !== null,
    isWarned,
    decision,
  }
}

/**
 * Whoever changes the absences of these pupils waits here for the others
 */
export async function lockPupils(pupilIds: string[], trx: TransactionClientContract) {
  await trx.rawQuery('select from people where id = any(?) order by id for no key update', [
    pupilIds,
  ] as any)
}

/**
 * Writes again the absences of these pupils on one day, once their roll calls have changed. Two
 * lessons can be called at the same moment: the second one waits here for the first, and then
 * sees what it has noted.
 */
export async function refreshAbsences(
  pupilIds: string[],
  day: string,
  trx: TransactionClientContract
) {
  if (pupilIds.length === 0) return
  await lockPupils(pupilIds, trx)
  const { rows } = await trx.rawQuery(NOTED, { pupils: pupilIds, day } as any)
  const lessonsOf = groupBy(
    rows as (LessonOfPupil & { pupilId: string })[],
    ({ pupilId }) => pupilId
  )
  const known = await Absence.query({ client: trx })
    .where('heldOn', day)
    .whereIn('pupilId', pupilIds)
    .orderBy('startMinute')
    .orderBy('id')
  const knownOf = groupBy(known, ({ pupilId }) => pupilId)
  for (const pupilId of pupilIds)
    await write(pupilId, day, knownOf(pupilId), periodsOf(lessonsOf(pupilId)), trx)
}

async function write(
  pupilId: string,
  heldOn: string,
  known: Absence[],
  periods: ReturnType<typeof periodsOf>,
  trx: TransactionClientContract
) {
  const notices = await AbsenceNotice.query({ client: trx }).whereIn(
    'absenceId',
    known.map(({ id }) => id)
  )
  const warned = new Set(notices.map(({ absenceId }) => absenceId))
  const { created, updated, removed } = reconcile(
    known.map((row) => describe(row, warned.has(row.id))),
    periods
  )
  const rows = new Map(known.map((row) => [row.id, row]))
  for (const id of removed) await rows.get(id)!.delete()
  for (const { id, isVoided, isWarned: _isWarned, decision: _decision, ...values } of updated) {
    const row = rows.get(id)!
    const voidedAt = isVoided ? (row.voidedAt ?? DateTime.now()) : null
    await row.merge({ ...values, voidedAt, version: row.version + 1 }).save()
  }
  await Absence.createMany(
    created.map(({ isVoided: _isVoided, isWarned: _isWarned, decision, ...values }) => ({
      ...{ pupilId, heldOn, version: 1 },
      ...values,
      ...decision,
      ...authorOf(known, values.isToReview),
    })),
    { client: trx }
  )
}

/**
 * The second part of an absence that was cut keeps who had handled it
 */
function authorOf(known: Absence[], isCopy: boolean) {
  const handled = isCopy ? known.find(({ handledBy }) => handledBy !== null) : undefined
  return { handledBy: handled?.handledBy ?? null, handledAt: handled?.handledAt ?? null }
}
