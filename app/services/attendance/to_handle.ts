import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import Absence from '#models/absence'
import { lastNoticesOf } from '#services/absences/warn_families'
import { findStatements } from '#services/absences/statement_reader'
import { familyStateOf } from '#services/absences/statements'
import { readYearDays } from '#services/attendance/history'
import { namePupils } from '#services/attendance/pupils'
import { describeAbsence, describeHandling } from '#services/attendance/shown_absence'
import FamilyService from '#services/family_service'
import { groupBy } from '#services/group_by'
import type { Rights } from '#services/rights_service'

const MOST_SHOWN = 500

/**
 * Lists the absences of the year that a family has explained and that wait for the school, the
 * oldest first. "total" also counts those that the list leaves out.
 */
export async function readAbsencesToHandle(rights: Rights, client: QueryClientContract) {
  const days = await readYearDays(client)
  const family = await new FamilyService(client).relativesOf(rights.personId)
  const open = await Absence.query({ client })
    .whereBetween('heldOn', [days.from, days.to])
    .where('schoolState', 'open')
    .whereNull('voidedAt')
    .whereNotIn('pupilId', [...family, rights.personId])
    .where(rights.pupils('attendance.handle', 'pupil_id') as any)
    .where((query) =>
      query.where('familyState', 'justified').orWhereRaw(
        `exists (select from absence_statements s where s.pupil_id = absences.pupil_id
            and absences.held_on between s.starts_on and s.ends_on)`
      )
    )
    .orderBy('heldOn')
    .orderBy('startMinute')
  const pupilIds = [...new Set(open.map(({ pupilId }) => pupilId))]
  const statements = await findStatements(pupilIds, days, client)
  const saidOf = groupBy(statements, ({ pupilId }) => pupilId)
  const waiting = open.filter((row) => familyStateOf(row, saidOf(row.pupilId)) === 'justified')
  const shown = waiting.slice(0, MOST_SHOWN)
  const shownIds = shown.map(({ pupilId }) => pupilId)
  const people = await namePupils(shownIds, days.to, client)
  const warned = await lastNoticesOf(
    shown.map(({ id }) => id),
    client
  )
  const used = await rights.explainAll('attendance.handle', [...new Set(shownIds)], client)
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
