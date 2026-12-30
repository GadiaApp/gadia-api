import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { StatementNotFound } from '#exceptions/attendance_exceptions'
import { OwnFamily } from '#exceptions/management_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import type Absence from '#models/absence'
import AbsenceStatement from '#models/absence_statement'
import { checkReason } from '#services/absences/known_reason'
import { lockPupils } from '#services/absences/refresh'
import { absencesDuring, checkIsHere, checkPeriod, renew } from '#services/absences/statement_rules'
import { type Period, touches } from '#services/absences/statements'
import FamilyService from '#services/family_service'
import type { Rights } from '#services/rights_service'

const END_OF_DAY = 1440

interface Said extends Period {
  reasonId?: string | null
  text?: string | null
}

/**
 * What the families tell the school by telephone or at the office, written down by those who
 * handle the absences
 */
export default class SchoolStatements {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  async add(pupilId: string, said: Said): Promise<Grant> {
    const grant = await this.open(pupilId)
    await checkPeriod(said, this.rights.day, this.trx)
    await checkIsHere(pupilId, said, this.trx)
    await checkReason([], said.reasonId, this.trx)
    await this.write(pupilId, said)
    await renew(await absencesDuring(pupilId, said, this.trx))
    return grant
  }

  /**
   * Any colleague can take it back: whoever answered the telephone may have left
   */
  async withdraw(id: string) {
    const find = () =>
      AbsenceStatement.query({ client: this.trx }).where({ id, isFromSchool: true }).first()
    const known = await find()
    if (!known) throw new StatementNotFound()
    const grant = await this.open(known.pupilId)
    const row = await find()
    if (!row) throw new StatementNotFound()
    await row.delete()
    await renew(await absencesDuring(row.pupilId, row, this.trx))
    return { pupilId: row.pupilId, grant }
  }

  /**
   * Says until when a pupil who is away stays so. It takes the place of what was said before, but
   * for an explanation; null only takes that away. The absence has to be locked.
   */
  async expect({ pupilId, heldOn, startMinute }: Absence, until: number | null) {
    const rest = { heldOn, startMinute, endMinute: END_OF_DAY }
    const day = { startsOn: heldOn, endsOn: heldOn }
    const former = await AbsenceStatement.query({ client: this.trx })
      .where({ pupilId, isFromSchool: true, ...day })
      .whereNull('reasonId')
      .whereNull('text')
    for (const row of former) if (touches(row, rest)) await row.delete()
    if (until !== null) await this.write(pupilId, { ...day, startMinute, endMinute: until })
  }

  private write(pupilId: string, { startsOn, startMinute, endsOn, endMinute, ...why }: Said) {
    return AbsenceStatement.create(
      {
        ...{ pupilId, startsOn, startMinute, endsOn, endMinute },
        reasonId: why.reasonId ?? null,
        text: why.text ?? null,
        isFromSchool: true,
        authorId: this.rights.personId,
        answeredAt: DateTime.now(),
      },
      { client: this.trx }
    )
  }

  private async open(pupilId: string): Promise<Grant> {
    const find = () => this.rights.explain('attendance.handle', pupilId, this.trx)
    if (!(await find())) throw new PupilNotFound()
    await lockPupils([pupilId], this.trx)
    const grant = await find()
    if (!grant) throw new PupilNotFound()
    const family = await new FamilyService(this.trx).relativesOf(this.rights.personId)
    if (pupilId === this.rights.personId || family.has(pupilId)) throw new OwnFamily(pupilId)
    return grant
  }
}
