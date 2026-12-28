import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { DateTime } from 'luxon'
import {
  AbsenceDecided,
  AbsenceReasonRefused,
  DocumentKindRefused,
  DocumentKnown,
  StatementNotFound,
} from '#exceptions/attendance_exceptions'
import { AbsenceTooLong } from '#exceptions/day_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import Absence from '#models/absence'
import AbsenceReason from '#models/absence_reason'
import AbsenceStatement from '#models/absence_statement'
import Enrolment from '#models/enrolment'
import SchoolYear from '#models/school_year'
import { lockPupils } from '#services/absences/refresh'
import { isDecided, type Period, touches } from '#services/absences/statements'
import { activeOn } from '#services/calendar'
import { documentTypeOf } from '#services/document_kind'
import FileService from '#services/file_service'
import type { Rights } from '#services/rights_service'

const MOST_DAYS = 60

interface Said extends Period {
  reasonId?: string | null
  text?: string | null
}

/**
 * What a guardian says about the absences of their child. Each change waits for those who decide
 * on this pupil, and tells them that something is new.
 */
export default class FamilyStatements {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract,
    private files = new FileService()
  ) {}

  async add(pupilId: string, said: Said) {
    const grant = await this.justifying(pupilId)
    if (!grant) throw new PupilNotFound()
    await lockPupils([pupilId], this.trx)
    await this.checkPeriod(said)
    await this.checkIsHere(pupilId, said.startsOn)
    await this.checkReason(said.reasonId)
    const absences = await this.touched(pupilId, said)
    if (absences.length > 0 && absences.every(isDecided)) throw new AbsenceDecided()
    const row = await AbsenceStatement.create(
      { ...said, pupilId, authorId: this.rights.personId },
      { client: this.trx }
    )
    await this.renew(absences)
    return { id: row.id, grant }
  }

  async withdraw(id: string) {
    const { row, grant, absences } = await this.openOwn(id)
    await row.delete()
    if (row.fileId) await this.files.remove(row.fileId, this.trx)
    await this.renew(absences)
    return { pupilId: row.pupilId, grant }
  }

  /**
   * A message has one document at most. Another one goes with another message.
   */
  async attach(id: string, content: Buffer) {
    const { row, grant, absences } = await this.openOwn(id)
    if (row.fileId) throw new DocumentKnown()
    const contentType = documentTypeOf(content)
    if (!contentType) throw new DocumentKindRefused()
    const file = await this.files.store(content, { name: 'statement', contentType }, this.trx)
    await row.merge({ fileId: file.id }).save()
    await this.renew(absences)
    return { pupilId: row.pupilId, grant }
  }

  /**
   * Finds a message that its author can still change: they have kept their access, and the school
   * has decided nothing with it.
   */
  private async openOwn(id: string) {
    const find = () =>
      AbsenceStatement.query({ client: this.trx }).where({ id, authorId: this.rights.personId })
    const known = await find().first()
    const grant = known && (await this.justifying(known.pupilId))
    if (!grant) throw new StatementNotFound()
    await lockPupils([known.pupilId], this.trx)
    const row = await find().first()
    if (!row) throw new StatementNotFound()
    const absences = await this.touched(row.pupilId, row)
    if (absences.some(isDecided)) throw new AbsenceDecided()
    return { row, grant, absences }
  }

  private justifying(pupilId: string): Promise<Grant | null> {
    return this.rights.explain('absence.justify', pupilId, this.trx)
  }

  private async touched(pupilId: string, period: Period) {
    const rows = await Absence.query({ client: this.trx })
      .where({ pupilId })
      .whereNull('voidedAt')
      .whereBetween('heldOn', [period.startsOn, period.endsOn])
    return rows.filter((row) => touches(period, row))
  }

  /**
   * Whoever was about to decide has to read the absence again
   */
  private async renew(absences: Absence[]) {
    for (const row of absences) await row.merge({ version: row.version + 1 }).save()
  }

  /**
   * It stays in the current school year, or in one to come
   */
  private async checkPeriod({ startsOn, startMinute, endsOn, endMinute }: Period) {
    const days = DateTime.fromISO(endsOn).diff(DateTime.fromISO(startsOn), 'days').days
    const isBackwards = days < 0 || (days === 0 && endMinute <= startMinute)
    if (isBackwards || days >= MOST_DAYS) throw new AbsenceTooLong()
    const client = this.trx
    const current = await SchoolYear.query({ client })
      .where('startsOn', '<=', this.rights.day)
      .orderBy('startsOn', 'desc')
      .first()
    const year = await SchoolYear.query({ client })
      .where('startsOn', '<=', startsOn)
      .where('endsOn', '>=', endsOn)
      .first()
    if (!year || (current && year.startsOn < current.startsOn)) throw new AbsenceTooLong()
  }

  /**
   * A family still reads what concerns a pupil who has left, but says nothing more of the days
   * that follow
   */
  private async checkIsHere(pupilId: string, day: string) {
    const query = Enrolment.query({ client: this.trx }).where({ pupilId })
    if (!(await activeOn(query, day).first())) throw new PupilNotFound()
  }

  private async checkReason(id: string | null | undefined) {
    if (!id) return
    const reason = await AbsenceReason.query({ client: this.trx })
      .where({ id, isShownToFamily: true })
      .whereNull('withdrawnAt')
      .forShare()
      .first()
    if (!reason) throw new AbsenceReasonRefused()
  }
}
