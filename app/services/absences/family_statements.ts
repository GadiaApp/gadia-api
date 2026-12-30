import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { DateTime } from 'luxon'
import {
  AbsenceDecided,
  AbsenceReasonRefused,
  DocumentKnown,
  DocumentsFull,
  StatementNotFound,
} from '#exceptions/attendance_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import AbsenceReason from '#models/absence_reason'
import AbsenceStatement from '#models/absence_statement'
import { lockPupils } from '#services/absences/refresh'
import { absencesDuring, checkIsHere, checkPeriod, renew } from '#services/absences/statement_rules'
import { isDecided, isWithin, type Period } from '#services/absences/statements'
import FileService from '#services/file_service'
import type { Rights } from '#services/rights_service'

const MOST_KEPT_BYTES = 60 * 1024 * 1024

const KEPT_BYTES = `
  select coalesce(sum(f.size), 0) as total
  from absence_statements s join stored_files f on f.id = s.file_id
  where s.author_id = ?`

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
    if (!(await this.justifying(pupilId))) throw new PupilNotFound()
    await this.lock(pupilId)
    const grant = await this.justifying(pupilId)
    if (!grant) throw new PupilNotFound()
    await checkPeriod(said, this.rights.day, this.trx)
    await checkIsHere(pupilId, said, this.trx)
    await this.checkReason(said.reasonId)
    const absences = await absencesDuring(pupilId, said, this.trx)
    if (absences.some((row) => isDecided(row) && isWithin(said, row))) throw new AbsenceDecided()
    const row = await AbsenceStatement.create(
      { ...said, pupilId, authorId: this.rights.personId, answeredAt: DateTime.now() },
      { client: this.trx }
    )
    await renew(absences)
    return { id: row.id, grant }
  }

  async withdraw(id: string) {
    const { row, grant, absences } = await this.openOwn(id)
    if (absences.some(isDecided)) throw new AbsenceDecided()
    await row.delete()
    if (row.fileId) await this.files.remove(row.fileId, this.trx)
    await renew(absences)
    return { pupilId: row.pupilId, grant }
  }

  /**
   * Refuses a document before it is received, without holding anything back
   */
  async checkAttachable(id: string) {
    const { row } = await this.findOwn(id)
    if (row.fileId) throw new DocumentKnown()
    const { rows } = await this.trx.rawQuery(KEPT_BYTES, [this.rights.personId])
    if (Number(rows[0].total) > MOST_KEPT_BYTES) throw new DocumentsFull()
  }

  /**
   * A message has one document at most. Another one goes with another message.
   */
  async attach(id: string, fileId: string) {
    const { row, grant, absences } = await this.openOwn(id)
    if (row.fileId) throw new DocumentKnown()
    if (absences.length > 0 && absences.every(isDecided)) throw new AbsenceDecided()
    await this.files.keep(fileId, this.trx)
    await row.merge({ fileId, answeredAt: DateTime.now() }).save()
    await renew(absences)
    return { pupilId: row.pupilId, grant }
  }

  /**
   * Finds a message of the person, as long as they keep their access
   */
  private async findOwn(id: string) {
    const row = await AbsenceStatement.query({ client: this.trx })
      .where({ id, authorId: this.rights.personId, isFromSchool: false })
      .first()
    const grant = row && (await this.justifying(row.pupilId))
    if (!grant) throw new StatementNotFound()
    return { row, grant }
  }

  private async openOwn(id: string) {
    const known = await this.findOwn(id)
    await this.lock(known.row.pupilId)
    const { row, grant } = await this.findOwn(id)
    return { row, grant, absences: await absencesDuring(row.pupilId, row, this.trx) }
  }

  /**
   * The author is locked too, in the same order as whoever changes an access
   */
  private lock(pupilId: string) {
    return lockPupils([pupilId, this.rights.personId], this.trx)
  }

  private justifying(pupilId: string): Promise<Grant | null> {
    return this.rights.explain('absence.justify', pupilId, this.trx)
  }

  private async checkReason(id: string | null | undefined) {
    if (!id) return
    const reason = await AbsenceReason.query({ client: this.trx })
      .where({ id, isShownToFamily: true, isValid: true })
      .whereNull('withdrawnAt')
      .forShare()
      .first()
    if (!reason) throw new AbsenceReasonRefused()
  }
}
