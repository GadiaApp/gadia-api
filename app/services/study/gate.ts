import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { GateAnswer } from '#contracts/leave'
import Enrolment from '#models/enrolment'
import Person from '#models/person'
import { findStatements } from '#services/absences/statement_reader'
import { touches } from '#services/absences/statements'
import { namePupils } from '#services/attendance/pupils'
import { readAttendanceSettings } from '#services/attendance/settings'
import { activeOn, schoolTime } from '#services/calendar'
import { matchShownNames } from '#services/name_search'
import { byName } from '#services/names'
import { readLeaveRules } from '#services/study/leave_rules'
import { findPupilsOut, readPupilDays } from '#services/study/pupil_days'
import { answerAtGate } from '#services/study/stay'

const MOST_FOUND = 20

/**
 * Finds the pupils of the school by their names, and tells whether each one can go out now. It
 * never tells why: neither a permission, nor an absence that the family has announced.
 */
export async function searchAtGate(name: string, client: QueryClientContract) {
  const { day, minute } = schoolTime()
  const found = await Person.query({ client })
    .whereIn(
      'id',
      activeOn(Enrolment.query({ client }).where('kind', 'class').select('pupilId'), day)
    )
    .where((query) => matchShownNames(query, name))
    .orderBy('lastName')
    .orderBy('firstName')
    .limit(MOST_FOUND + 1)
  const ids = found.slice(0, MOST_FOUND).map(({ id }) => id)
  const people = await namePupils(ids, day, client)
  const ruleOf = await readLeaveRules(ids, day, client)
  const dayOf = await readPupilDays(ids, day, client)
  const { halfDayCut } = await readAttendanceSettings(client)
  const now = { startMinute: minute, endMinute: minute + 1 }
  const out = await findPupilsOut(ids, day, now, client)
  const said = await findStatements(ids, { from: day, to: day }, client)
  const announced = new Set(
    said.filter((one) => touches(one, { heldOn: day, ...now })).map(({ pupilId }) => pupilId)
  )
  const answerFor = (id: string): GateAnswer =>
    out.has(id) || announced.has(id)
      ? 'ask'
      : answerAtGate(ruleOf(id), dayOf(id), minute, halfDayCut)
  return {
    day,
    minute,
    hasMore: found.length > MOST_FOUND,
    pupils: [...people.values()]
      .sort(byName)
      .map((pupil) => ({ pupil, answer: answerFor(pupil.id) })),
  }
}
