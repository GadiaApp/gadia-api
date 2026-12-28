import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { ExemptionNotFound } from '#exceptions/attendance_exceptions'
import { OwnFamily } from '#exceptions/management_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import Exemption from '#models/exemption'
import { lockPupils, refreshAbsences } from '#services/absences/refresh'
import FamilyService from '#services/family_service'
import type { Rights } from '#services/rights_service'

export interface ExemptionPeriod {
  startsOn: string
  endsOn: string
  mustAttend: boolean
}

const CALLED_DAYS = `
  select distinct cast(o.held_on as text) as day
  from attendances a join roll_calls r on r.id = a.roll_call_id
    join occurrences o on o.id = r.occurrence_id
  where a.pupil_id = :pupil and a.state = 'absent' and o.subject_id = :subject
    and o.held_on between :from and :to
  order by day`

/**
 * Opens a pupil whose absences somebody handles, and keeps the others waiting until the end of
 * the transaction. Nobody does it for their own family.
 */
export async function openPupil(pupilId: string, rights: Rights, trx: TransactionClientContract) {
  await lockPupils([pupilId], trx)
  const grant = await rights.explain('attendance.handle', pupilId, trx)
  if (!grant) throw new PupilNotFound()
  const family = await new FamilyService(trx).relativesOf(rights.personId)
  if (pupilId === rights.personId || family.has(pupilId)) throw new OwnFamily(pupilId)
  return grant
}

/**
 * Writes who does not take part in a subject. The absences of the lessons already called follow.
 */
export default class Exemptions {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  async add(pupilId: string, subjectId: string, period: ExemptionPeriod) {
    const grant = await openPupil(pupilId, this.rights, this.trx)
    const values = { pupilId, subjectId, ...period, authorId: this.rights.personId }
    const row = await Exemption.create(values, { client: this.trx })
    await this.refresh(row, [period])
    return { id: row.id, pupilId, grant }
  }

  async change(id: string, period: ExemptionPeriod) {
    const { row, grant } = await this.open(id)
    const former = { startsOn: row.startsOn, endsOn: row.endsOn }
    await row.merge(period).save()
    await this.refresh(row, [former, period])
    return { pupilId: row.pupilId, grant }
  }

  async remove(id: string) {
    const { row, grant } = await this.open(id)
    await row.delete()
    await this.refresh(row, [row])
    return { pupilId: row.pupilId, grant }
  }

  private async open(id: string): Promise<{ row: Exemption; grant: Grant }> {
    const known = await Exemption.find(id, { client: this.trx })
    if (!known) throw new ExemptionNotFound()
    const grant = await openPupil(known.pupilId, this.rights, this.trx)
    const row = await Exemption.find(id, { client: this.trx })
    if (!row) throw new ExemptionNotFound()
    return { row, grant }
  }

  private async refresh(
    { pupilId, subjectId }: Exemption,
    periods: Pick<ExemptionPeriod, 'startsOn' | 'endsOn'>[]
  ) {
    const days = new Set<string>()
    for (const { startsOn, endsOn } of periods) {
      const values = { pupil: pupilId, subject: subjectId, from: startsOn, to: endsOn }
      const { rows } = await this.trx.rawQuery(CALLED_DAYS, values)
      for (const { day } of rows) days.add(day)
    }
    for (const day of days) await refreshAbsences([pupilId], day, this.trx)
  }
}

export async function listExemptions(pupilId: string, from: string, client: QueryClientContract) {
  const rows = await Exemption.query({ client })
    .where({ pupilId })
    .where('endsOn', '>=', from)
    .preload('subject')
    .orderBy('startsOn', 'desc')
    .orderBy('id')
  return rows.map(({ id, subject, startsOn, endsOn, mustAttend }) => ({
    id,
    subject: { id: subject.id, name: subject.name },
    startsOn,
    endsOn,
    mustAttend,
  }))
}

const SUBJECTS = `
  select distinct s.id, s.name
  from enrolments e join course_groups cg on cg.group_id = e.group_id
    join courses c on c.id = cg.course_id join subjects s on s.id = c.subject_id
  where e.pupil_id = :pupil and e.starts_on <= :day and (e.ends_on is null or e.ends_on >= :day)
  order by s.name`

/**
 * The subjects that a pupil has on a day
 */
export async function listSubjectsOf(
  pupilId: string,
  day: string,
  client: QueryClientContract
): Promise<{ id: string; name: string }[]> {
  const { rows } = await client.rawQuery(SUBJECTS, { pupil: pupilId, day })
  return rows
}
