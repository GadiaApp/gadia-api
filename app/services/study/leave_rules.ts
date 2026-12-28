import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { LeaveRule } from '#contracts/leave'
import type { Grant } from '#contracts/rights'
import { OwnFamily } from '#exceptions/management_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Enrolment from '#models/enrolment'
import LeaveRuleRow from '#models/leave_rule'
import { lockPupils } from '#services/absences/refresh'
import { namePupils } from '#services/attendance/pupils'
import { activeOn, dayBefore, today } from '#services/calendar'
import FamilyService from '#services/family_service'
import { byName } from '#services/names'
import type { Rights } from '#services/rights_service'

const NOTHING: LeaveRule = { regime: null, permission: null }

const describe = ({ regime, permission }: LeaveRuleRow): LeaveRule => ({ regime, permission })

/**
 * Tells the rule of each pupil on a day
 */
export async function readLeaveRules(
  pupilIds: string[],
  day: string,
  client: QueryClientContract
): Promise<(pupilId: string) => LeaveRule> {
  const rows = await activeOn(LeaveRuleRow.query({ client }).whereIn('pupilId', pupilIds), day)
  const rules = new Map(rows.map((row) => [row.pupilId, describe(row)]))
  return (pupilId) => rules.get(pupilId) ?? NOTHING
}

/**
 * Lists the pupils of a class or group whose absences the person handles, with their rules
 */
export async function listLeaveRules(groupId: string, rights: Rights, client: QueryClientContract) {
  const grant = await rights.explainGroup('attendance.handle', groupId, false, client)
  if (!grant) throw new StructureNotFound()
  const day = today()
  const links = await activeOn(
    Enrolment.query({ client })
      .where({ groupId })
      .where(rights.pupils('attendance.handle', 'pupil_id') as any),
    day
  )
  const ids = links.map(({ pupilId }) => pupilId)
  const people = await namePupils(ids, day, client)
  const ruleOf = await readLeaveRules(ids, day, client)
  const family = await new FamilyService(client).relativesOf(rights.personId)
  return {
    grants: [grant],
    content: {
      pupils: [...people.values()]
        .map((pupil) => ({
          pupil,
          ...ruleOf(pupil.id),
          isRelative: pupil.id === rights.personId || family.has(pupil.id),
        }))
        .sort((one, other) => byName(one.pupil, other.pupil)),
    },
  }
}

/**
 * Writes what the guardians have signed, from today. What was true before stays written, and
 * a value that is not given does not change. Returns the right used for each pupil.
 */
export async function changeLeaveRules(
  pupilIds: string[],
  values: Partial<LeaveRule>,
  rights: Rights,
  trx: TransactionClientContract
): Promise<Map<string, Grant>> {
  await lockPupils(pupilIds, trx)
  const used = await rights.explainEach('attendance.handle', pupilIds, trx)
  if (used.size < pupilIds.length) throw new PupilNotFound()
  const family = await new FamilyService(trx).relativesOf(rights.personId)
  const own = pupilIds.find((id) => id === rights.personId || family.has(id))
  if (own) throw new OwnFamily(own)

  const day = today()
  const rows = await activeOn(LeaveRuleRow.query({ client: trx }).whereIn('pupilId', pupilIds), day)
  const former = new Map(rows.map((row) => [row.pupilId, row]))
  const authorId = rights.personId
  for (const pupilId of pupilIds) {
    const row = former.get(pupilId)
    const before = row ? describe(row) : NOTHING
    const next = { ...before, ...values }
    if (next.regime === before.regime && next.permission === before.permission) continue
    if (row?.startsOn === day) {
      await row.merge({ ...next, authorId }).save()
      continue
    }
    if (row) await row.merge({ endsOn: dayBefore(day) }).save()
    const created = { pupilId, ...next, startsOn: day, endsOn: null, authorId }
    await LeaveRuleRow.create(created, { client: trx })
  }
  return used
}
