import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { OwnFamily } from '#exceptions/management_exceptions'
import Absence from '#models/absence'
import SchoolYear from '#models/school_year'
import { describeForSchool, findStatements } from '#services/absences/statement_reader'
import { listExemptions, listSubjectsOf } from '#services/absences/exemptions'
import { lastNoticesOf } from '#services/absences/warn_families'
import { type Days, listNoted, missedDuring, type NotedPupil } from '#services/attendance/marks'
import { countMonths, listHalfDays, readFollowUps } from '#services/attendance/half_day_board'
import { readAttendanceSettings } from '#services/attendance/settings'
import { namePupils } from '#services/attendance/pupils'
import { describeAbsence, describeHandling } from '#services/attendance/shown_absence'
import { schoolTime } from '#services/calendar'
import { listLetters } from '#services/letters/letter_list'
import FamilyService from '#services/family_service'
import type { Rights } from '#services/rights_service'
import { readLeaveRules } from '#services/study/leave_rules'

export const describeLate = ({ lesson, lateMinutes }: NotedPupil) => ({
  lesson,
  minutes: lateMinutes!,
})

export const isLate = ({ state }: NotedPupil) => state === 'late'

/**
 * The current school year until today, or the last one during the summer
 */
export async function readYearDays(client: QueryClientContract): Promise<Days> {
  const { day } = schoolTime()
  const year = await SchoolYear.query({ client })
    .where('startsOn', '<=', day)
    .orderBy('startsOn', 'desc')
    .first()
  return { from: year?.startsOn ?? day, to: day }
}

/**
 * Lists everything noted of a pupil in the current school year, the last first, or null for a
 * pupil out of reach. An absence that was handled then voided stays in it.
 */
export async function readHistory(pupilId: string, rights: Rights, client: QueryClientContract) {
  const grant = await rights.explain('attendance.handle', pupilId)
  if (!grant) return null
  const family = await new FamilyService(client).relativesOf(rights.personId)
  if (pupilId === rights.personId || family.has(pupilId)) throw new OwnFamily(pupilId)

  const days = await readYearDays(client)
  const rows = await Absence.query({ client })
    .where({ pupilId })
    .whereBetween('heldOn', [days.from, days.to])
    .orderBy('heldOn', 'desc')
    .orderBy('startMinute', 'desc')
  const noted = await listNoted(days, [pupilId], client)
  const statements = await findStatements([pupilId], { from: days.from, to: null }, client)
    .preload('author')
    .preload('reason')
  const people = await namePupils([pupilId], days.to, client)
  const rules = await readAttendanceSettings(client)
  const halvesOf = await listHalfDays([pupilId], days, rules, client)
  const halfDays = halvesOf(pupilId)
  const handledOf = await readFollowUps([pupilId], days, client)
  const warned = await lastNoticesOf(
    rows.map(({ id }) => id),
    client
  )
  return {
    grants: [grant],
    content: {
      pupil: people.get(pupilId)!,
      ...days,
      absences: rows.map((row) => ({
        ...describeAbsence(row),
        isVoided: row.voidedAt !== null,
        missed: missedDuring(noted, row),
        handling: describeHandling(row, statements, warned.get(row.id)),
      })),
      statements: statements.map(describeForSchool),
      lates: noted.filter(isLate).map(describeLate).reverse(),
      halfDays,
      months: countMonths(halfDays, rules).map((one) => ({
        ...one,
        handled: handledOf(pupilId, one.month, one.reached),
      })),
      exemptions: await listExemptions(pupilId, days.from, client),
      subjects: await listSubjectsOf(pupilId, days.to, client),
      leave: (await readLeaveRules([pupilId], days.to, client))(pupilId),
      letters: await listLetters(pupilId, days.from, client),
    },
  }
}

/**
 * Lists the absences and the delays of a week, for the head teachers of a class. Nothing says
 * why a pupil was away.
 */
export async function readClasses(day: string, rights: Rights, client: QueryClientContract) {
  const monday = DateTime.fromISO(day).startOf('week')
  const days: Days = { from: monday.toISODate()!, to: monday.plus({ days: 6 }).toISODate()! }
  const mine = await client
    .from('enrolments')
    .where(rights.pupils('attendance.class', 'pupil_id') as any)
    .distinct('pupil_id')
  const pupilIds = mine.map((row) => row.pupil_id as string)
  const rows = await Absence.query({ client })
    .whereIn('pupilId', pupilIds)
    .whereBetween('heldOn', [days.from, days.to])
    .whereNull('voidedAt')
    .orderBy('heldOn')
    .orderBy('startMinute')
  const noted = await listNoted(days, pupilIds, client)
  const people = await namePupils(pupilIds, rights.day, client)
  return {
    grants: rights.of('attendance.class'),
    content: {
      ...days,
      absences: rows.map((row) => ({ ...describeAbsence(row), pupil: people.get(row.pupilId)! })),
      lates: noted
        .filter(isLate)
        .map((one) => ({ ...describeLate(one), pupil: people.get(one.pupilId)! })),
    },
  }
}
