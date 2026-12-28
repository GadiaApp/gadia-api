import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { StudyPlace } from '#contracts/leave'
import type { Grant } from '#contracts/rights'
import { AttendanceInvalid, LessonNotBegun } from '#exceptions/attendance_exceptions'
import { PupilNotFound, RightMissing } from '#exceptions/rights_exceptions'
import { ChangedMeanwhile, StructureNotFound } from '#exceptions/structure_exceptions'
import Absence from '#models/absence'
import StudyAttendance from '#models/study_attendance'
import StudyCall from '#models/study_call'
import { refreshAbsences } from '#services/absences/refresh'
import { findStatements } from '#services/absences/statement_reader'
import { touches } from '#services/absences/statements'
import { namePupils } from '#services/attendance/pupils'
import { schoolTime } from '#services/calendar'
import FamilyService from '#services/family_service'
import { byName } from '#services/names'
import type { Rights } from '#services/rights_service'
import type { Hours } from '#services/study/stay'
import StudyDay from '#services/study/study_day'

export interface StudyPeriod extends Hours {
  day: string
  place: StudyPlace
}

export interface StudyList {
  /**
   * Version that the person had on the screen, 0 when nobody had called yet
   */
  version: number
  present: string[]
  absent: string[]
}

/**
 * The past belongs to those who correct the roll calls
 */
function openDay(day: string, rights: Rights): Grant[] {
  const isPast = day < schoolTime().day
  const grants = rights
    .of(isPast ? 'attendance.correct' : 'attendance.study')
    .filter(({ scope }) => scope.kind === 'school')
  if (grants.length === 0) throw new RightMissing()
  return grants.slice(0, 1)
}

/**
 * Lists the hours of a day, with how many pupils are waited for and what was called
 */
export async function readStudyDay(day: string, rights: Rights, client: QueryClientContract) {
  const grants = openDay(day, rights)
  const school = await StudyDay.read(day, client)
  const calls = await StudyCall.query({ client }).where('heldOn', day).preload('attendances')
  const isAt = (one: Hours) => (other: Hours) =>
    one.startMinute === other.startMinute && one.endMinute === other.endMinute
  const former = calls.filter((call, index) => {
    const isFirst = calls.findIndex(isAt(call)) === index
    return isFirst && !school.holds(call)
  })
  const hours = [...school.slots, ...former].toSorted(
    (one, other) => one.startMinute - other.startMinute
  )
  const slots = []
  for (const { startMinute, endMinute } of hours) {
    const period = { startMinute, endMinute }
    const expected = await school.listExpected(period)
    slots.push({
      ...period,
      expected: expected.length,
      calls: calls.filter(isAt(period)).map(({ place, attendances, updatedAt }) => ({
        place,
        present: attendances.filter(({ isPresent }) => isPresent).length,
        absent: attendances.filter(({ isPresent }) => !isPresent).length,
        updatedAt: updatedAt.toUTC().toISO()!,
      })),
    })
  }
  return { grants, content: { day, minute: schoolTime().minute, slots } }
}

const findCall = (
  { day, startMinute, endMinute, place }: StudyPeriod,
  client: QueryClientContract
) =>
  StudyCall.query({ client })
    .where({ heldOn: day, startMinute, endMinute, place })
    .preload('attendances')
    .first()

/**
 * Lists the pupils to call in a place, by name: those who are waited for in the study room, and
 * those whom somebody has added. "isElsewhere" is for who was seen in the other place, and
 * "isAway" for who has missed a lesson before, and was not seen since.
 */
export async function readStudyCall(
  period: StudyPeriod,
  rights: Rights,
  client: QueryClientContract
) {
  const { day, startMinute, endMinute, place } = period
  const grants = openDay(day, rights)
  const school = await StudyDay.read(day, client)
  const call = await findCall(period, client)
  if (!call && !school.holds(period)) throw new StructureNotFound()
  const noted = new Map(call?.attendances.map((row) => [row.pupilId, row.isPresent]))
  const expected = new Set(place === 'study' ? await school.listExpected(period) : [])
  const ids = [...new Set([...expected, ...noted.keys()])]

  const people = await namePupils(ids, day, client)
  const hours = { heldOn: day, startMinute, endMinute }
  const said = await findStatements(ids, { from: day, to: day }, client)
  const announced = new Set(said.filter((one) => touches(one, hours)).map(({ pupilId }) => pupilId))
  const others = await StudyAttendance.query({ client })
    .whereIn('pupilId', ids)
    .where('isPresent', true)
    .whereHas('call', (other) =>
      other
        .where({ heldOn: day })
        .whereNot('place', place)
        .where('startMinute', '<', endMinute)
        .where('endMinute', '>', startMinute)
    )
  const elsewhere = new Set(others.map(({ pupilId }) => pupilId))
  const absences = await Absence.query({ client })
    .where({ heldOn: day, isOver: false })
    .whereNull('voidedAt')
    .where('startMinute', '<', startMinute)
    .whereIn('pupilId', ids)
  const away = new Set(absences.map(({ pupilId }) => pupilId))
  const family = await new FamilyService(client).relativesOf(rights.personId)
  return {
    grants,
    content: {
      ...period,
      version: call?.version ?? 0,
      canWrite: hasBegun(period),
      pupils: [...people.values()]
        .map((pupil) => ({
          pupil,
          isPresent: noted.get(pupil.id) ?? null,
          isExpected: expected.has(pupil.id),
          isAnnounced: announced.has(pupil.id),
          isElsewhere: elsewhere.has(pupil.id),
          isAway: away.has(pupil.id),
          isRelative: pupil.id === rights.personId || family.has(pupil.id),
        }))
        .sort((one, other) => byName(one.pupil, other.pupil)),
    },
  }
}

function hasBegun({ day, startMinute }: StudyPeriod) {
  const now = schoolTime()
  return day < now.day || (day === now.day && startMinute <= now.minute)
}

/**
 * Writes the whole list of a place. A pupil who is not in it any more is forgotten, and nobody
 * notes their own family.
 */
export async function writeStudyCall(
  period: StudyPeriod,
  { version, present, absent }: StudyList,
  rights: Rights,
  trx: TransactionClientContract
) {
  const { day, place, startMinute, endMinute } = period
  const grants = openDay(day, rights)
  if (!hasBegun(period)) throw new LessonNotBegun()
  const former = await StudyCall.query({ client: trx })
    .where({ heldOn: day, startMinute, endMinute, place })
    .forUpdate()
    .preload('attendances')
    .first()
  const school = await StudyDay.read(day, trx)
  if (!former && !school.holds(period)) throw new StructureNotFound()
  if ((former?.version ?? 0) !== version) throw new ChangedMeanwhile()

  const list = new Map([
    ...present.map((id) => [id, true] as const),
    ...absent.map((id) => [id, false] as const),
  ])
  if (list.size < present.length + absent.length) throw new AttendanceInvalid()
  const rows = new Map(former?.attendances.map((row) => [row.pupilId, row]))
  if ([...list.keys()].some((id) => !school.pupilIds.has(id) && !rows.has(id)))
    throw new PupilNotFound()

  const authorId = rights.personId
  const values = { version: version + 1, authorId }
  const call = former
    ? await former.merge(values).save()
    : await StudyCall.create(
        { ...{ heldOn: day, startMinute, endMinute, place }, ...values },
        { client: trx }
      )
  const family = await new FamilyService(trx).relativesOf(authorId)
  const isRelative = (id: string) => id === authorId || family.has(id)
  const touched: string[] = []
  for (const [pupilId, row] of rows) {
    if (list.has(pupilId) || isRelative(pupilId)) continue
    await row.delete()
    touched.push(pupilId)
  }
  const created = []
  for (const [pupilId, isPresent] of list) {
    const row = rows.get(pupilId)
    if (isRelative(pupilId) || row?.isPresent === isPresent) continue
    if (row) await row.merge({ isPresent, notedBy: authorId }).save()
    else created.push({ studyCallId: call.id, pupilId, isPresent, notedBy: authorId })
    touched.push(pupilId)
  }
  await StudyAttendance.createMany(created, { client: trx })
  await refreshAbsences(touched, day, trx)
  return { id: call.id, grants }
}
