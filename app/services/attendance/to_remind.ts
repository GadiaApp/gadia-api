import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import Absence from '#models/absence'
import { findStatements } from '#services/absences/statement_reader'
import { familyStateOf } from '#services/absences/statements'
import { lastNoticesOf } from '#services/absences/warn_families'
import { readYearDays } from '#services/attendance/history'
import { namePupils } from '#services/attendance/pupils'
import { readAttendanceSettings } from '#services/attendance/settings'
import { describeAbsence, describeHandling } from '#services/attendance/shown_absence'
import FamilyService from '#services/family_service'
import { groupBy } from '#services/group_by'
import type { Rights } from '#services/rights_service'

const MOST_SHOWN = 200

/**
 * Lists the absences that no family has explained some days after it was warned, those that wait
 * for the longest time first. Nothing is sent: somebody decides. "total" also counts those that
 * the list leaves out.
 */
export async function readAbsencesToRemind(rights: Rights, client: QueryClientContract) {
  const { reminderDays } = await readAttendanceSettings(client)
  const limit = DateTime.now().minus({ days: reminderDays })
  const days = await readYearDays(client)
  const family = await new FamilyService(client).relativesOf(rights.personId)
  const open = await Absence.query({ client })
    .whereBetween('heldOn', [days.from, days.to])
    .where('schoolState', 'open')
    .whereNot('familyState', 'justified')
    .whereNull('voidedAt')
    .whereNotIn('pupilId', [...family, rights.personId])
    .where(rights.pupils('attendance.handle', 'pupil_id') as any)
  const warned = await lastNoticesOf(
    open.map(({ id }) => id),
    client
  )
  const pupilIds = [...new Set(open.map(({ pupilId }) => pupilId))]
  const saidOf = groupBy(await findStatements(pupilIds, days, client), ({ pupilId }) => pupilId)
  const waiting = open
    .filter((row) => {
      const warnedAt = warned.get(row.id)
      return (
        warnedAt !== undefined &&
        warnedAt <= limit &&
        familyStateOf(row, saidOf(row.pupilId)) !== 'justified'
      )
    })
    .toSorted((one, other) => warned.get(one.id)!.toMillis() - warned.get(other.id)!.toMillis())
  const shown = waiting.slice(0, MOST_SHOWN)
  const shownIds = [...new Set(shown.map(({ pupilId }) => pupilId))]
  const people = await namePupils(shownIds, days.to, client)
  const used = await rights.explainAll('attendance.handle', shownIds, client)
  return {
    grants: used.length > 0 ? used : rights.of('attendance.handle').slice(0, 1),
    content: {
      total: waiting.length,
      absences: shown.map((row) => ({
        ...describeAbsence(row),
        pupil: people.get(row.pupilId)!,
        handling: describeHandling(row, saidOf(row.pupilId), warned.get(row.id)),
      })),
    },
  }
}
