import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import Absence from '#models/absence'
import AbsenceReason from '#models/absence_reason'
import type AbsenceStatement from '#models/absence_statement'
import { describeStatement, findStatements, joinPeriods } from '#services/absences/statement_reader'
import { familyStateOf, isDecided, touches } from '#services/absences/statements'
import { describeLate, isLate, readYearDays } from '#services/attendance/history'
import { listNoted, missedDuring, type NotedPupil } from '#services/attendance/marks'
import { namePupils } from '#services/attendance/pupils'
import { schoolTime } from '#services/calendar'
import { groupBy } from '#services/group_by'
import { byName } from '#services/names'
import { findHiddenStatements } from '#services/pupil_record/exclusion_absence'
import type { Rights } from '#services/rights_service'
import { readLeaveRules } from '#services/study/leave_rules'

interface Seen {
  statements: AbsenceStatement[]
  noted: NotedPupil[]
  reasons: Map<string, string>
  canJustify: boolean
}

/**
 * What a family and the pupil read. The reason only comes once the school has accepted it: until
 * then, it would tell one parent what the other one has written.
 */
function describeForFamily(row: Absence, { statements, noted, reasons, canJustify }: Seen) {
  const state = isDecided(row) ? row.schoolState : familyStateOf(row, statements)
  return {
    id: row.id,
    date: row.heldOn,
    startMinute: row.startMinute,
    endMinute: row.endMinute,
    isOver: row.isOver,
    state,
    reason: state === 'accepted' && row.reasonId ? (reasons.get(row.reasonId) ?? null) : null,
    message: (state === 'asked' || state === 'refused') && canJustify ? row.familyMessage : null,
    missed: missedDuring(noted, row),
  }
}

/**
 * Reads the absences of the children of a person, or their own. Nobody learns who else has
 * written, nor what.
 */
export async function readFamilyBoard(rights: Rights, client: QueryClientContract) {
  const { day, minute } = schoolTime()
  const people = await client
    .from('people')
    .where(rights.pupils('absence.follow') as any)
    .select('id')
  const ids = people.map(({ id }) => id as string)
  const followed = await rights.explainEach('absence.follow', ids, client)
  const justified = await rights.explainEach('absence.justify', ids, client)
  const days = await readYearDays(client)

  const absences = await Absence.query({ client })
    .whereIn('pupilId', ids)
    .whereBetween('heldOn', [days.from, days.to])
    .whereNull('voidedAt')
    .orderBy('heldOn', 'desc')
    .orderBy('startMinute', 'desc')
  const said = await findStatements(ids, { from: days.from, to: null }, client).preload('reason')
  const hidden = await findHiddenStatements(ids, client)
  const statements = said.filter(({ id }) => !hidden.has(id))
  const shown = await AbsenceReason.query({ client }).where('isShownToFamily', true)
  const reasons = new Map(shown.map(({ id, name }) => [id, name]))
  const noted = await listNoted(days, ids, client)
  const lates = noted.filter(isLate).reverse()
  const names = await namePupils(ids, day, client)
  const leaveOf = await readLeaveRules(ids, day, client)

  const absencesOf = groupBy(absences, ({ pupilId }) => pupilId)
  const statementsOf = groupBy(statements, ({ pupilId }) => pupilId)
  const latesOf = groupBy(lates, ({ pupilId }) => pupilId)
  const isToCome = ({ endsOn, endMinute }: AbsenceStatement) =>
    endsOn > day || (endsOn === day && endMinute > minute)

  const children = ids.map((id) => {
    const canJustify = justified.has(id)
    const told = statementsOf(id)
    const away = absencesOf(id)
    const own = canJustify
      ? told.filter(({ authorId, isFromSchool }) => authorId === rights.personId && !isFromSchool)
      : []
    return {
      pupil: names.get(id)!,
      canJustify,
      leave: leaveOf(id),
      absences: away.map((row) =>
        describeForFamily(row, { statements: told, noted, reasons, canJustify })
      ),
      lates: latesOf(id).map(describeLate),
      announced: joinPeriods(told.filter(isToCome)),
      statements: own.map((row) => ({
        ...describeStatement(row),
        canWithdraw: !away.some((one) => isDecided(one) && touches(row, one)),
      })),
    }
  })
  return {
    grants: [...new Set([...rights.of('absence.follow').slice(0, 1), ...followed.values()])],
    content: {
      ...days,
      readAt: DateTime.now().toUTC().toISO()!,
      children: children.sort((one, other) => byName(one.pupil, other.pupil)),
    },
  }
}
