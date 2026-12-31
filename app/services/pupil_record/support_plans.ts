import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { PlanType } from '#contracts/pupil_record'
import { PlanNotFound } from '#exceptions/record_exceptions'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import SupportPlan from '#models/support_plan'
import { namePupils } from '#services/attendance/pupils'
import { activeOn, schoolTime } from '#services/calendar'
import { groupBy } from '#services/group_by'
import { byName } from '#services/names'
import { kinOf, openPupils, refuseOwnFamily } from '#services/pupil_record/access'
import type { Rights } from '#services/rights_service'

export interface PlanValues {
  type: PlanType
  startsOn: string
  endsOn: string

  /**
   * When the family has agreed. Until then, no teacher reads anything.
   */
  agreedOn: string | null
  adjustments: string[]
}

const describePlan = ({ type, startsOn, endsOn, adjustments }: SupportPlan) => ({
  ...{ type, startsOn, endsOn, adjustments },
})

/**
 * What is adapted for the pupils
 */
export default class SupportPlans {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  async add(pupilId: string, values: PlanValues) {
    const grants = await openPupils('support.manage', [pupilId], this.rights, this.trx)
    const authorId = this.rights.personId
    const row = await SupportPlan.create(
      { ...values, pupilId, authorId, version: 1 },
      { client: this.trx }
    )
    return { id: row.id, pupilId, grants }
  }

  async change(id: string, version: number, values: PlanValues) {
    const { row, grants } = await this.open(id, version)
    await row.merge({ ...values, version: version + 1 }).save()
    return { id, pupilId: row.pupilId, grants }
  }

  async remove(id: string, version: number) {
    const { row, grants } = await this.open(id, version)
    await row.delete()
    return { id, pupilId: row.pupilId, grants }
  }

  private async open(id: string, version: number) {
    const row = await SupportPlan.query({ client: this.trx }).where({ id }).forUpdate().first()
    const grant = row && (await this.rights.explain('support.manage', row.pupilId, this.trx))
    if (!grant) throw new PlanNotFound()
    await refuseOwnFamily([row.pupilId], this.rights, this.trx)
    if (row.version !== version) throw new ChangedMeanwhile()
    return { row, grants: [grant] }
  }
}

/**
 * Lists the plans that somebody writes, those that are over included
 */
export async function listPlans(rights: Rights, client: QueryClientContract) {
  const kin = await kinOf(rights, client)
  const rows = await SupportPlan.query({ client })
    .where(rights.pupils('support.manage', 'support_plans.pupil_id') as any)
    .whereNotIn('pupilId', [...kin])
    .orderBy('startsOn', 'desc')
  const ids = rows.map(({ pupilId }) => pupilId)
  const { day } = schoolTime()
  const names = await namePupils(ids, day, client)
  const used = await rights.explainAll('support.manage', ids, client)
  return {
    grants: [...new Set([...rights.of('support.manage').slice(0, 1), ...used])],
    content: {
      plans: rows
        .map((row) => ({
          ...describePlan(row),
          ...{ id: row.id, version: row.version, agreedOn: row.agreedOn },
          pupil: names.get(row.pupilId)!,
          isOver: row.endsOn < day,
        }))
        .sort((one, other) => byName(one.pupil, other.pupil)),
    },
  }
}

const agreedOn = (pupilIds: string[], day: string, client: QueryClientContract) =>
  activeOn(SupportPlan.query({ client }), day)
    .whereIn('pupilId', pupilIds)
    .where('agreedOn', '<=', day)
    .orderBy('startsOn')

/**
 * The plans of today for the family of the pupils
 */
export async function readPlansOf(pupilIds: string[], day: string, client: QueryClientContract) {
  const rows = await agreedOn(pupilIds, day, client)
  const rowsOf = groupBy(rows, ({ pupilId }) => pupilId)
  return (pupilId: string) => rowsOf(pupilId).map(describePlan)
}

/**
 * What a teacher adapts for their pupils today. The type of a plan is never told: it would say
 * that a pupil is ill or disabled.
 */
export async function listAdjustments(rights: Rights, client: QueryClientContract) {
  const { day } = schoolTime()
  const people = await client
    .from('people')
    .where(rights.pupils('support.apply') as any)
    .select('id')
  const rows = await agreedOn(
    people.map(({ id }) => id as string),
    day,
    client
  )
  const rowsOf = groupBy(rows, ({ pupilId }) => pupilId)
  const ids = [...new Set(rows.map(({ pupilId }) => pupilId))]
  const names = await namePupils(ids, day, client)
  return {
    grants: rights.of('support.apply'),
    content: {
      pupils: ids
        .map((id) => ({
          pupil: names.get(id)!,
          adjustments: [...new Set(rowsOf(id).flatMap(({ adjustments }) => adjustments))],
        }))
        .sort((one, other) => byName(one.pupil, other.pupil)),
    },
  }
}
