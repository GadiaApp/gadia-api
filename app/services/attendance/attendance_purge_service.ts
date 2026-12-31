import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Absence from '#models/absence'
import AbsenceStatement from '#models/absence_statement'
import { findStatements } from '#services/absences/statement_reader'
import { familyStateOf } from '#services/absences/statements'
import { schoolTime } from '#services/calendar'
import FileService from '#services/file_service'
import { groupBy } from '#services/group_by'

/**
 * How long the ministry asks to keep excuses, certificates and reminders to families
 */
const KEPT_FOR = { years: 1 }

const OFFERS_KEPT_FOR = { days: 30 }

const FIRST_DAY = '1900-01-01'

const REASONS = `
  update absences a set
    was_counted = coalesce((select is_counted from absence_reasons r where r.id = a.reason_id), a.was_counted),
    reason_id = null, comment = null, family_message = null, updated_at = now()
  where a.held_on < :limit
    and (a.reason_id is not null or a.comment is not null or a.family_message is not null)`

/**
 * Erases why the pupils were away a year ago. The roll calls stay, and so does whether each
 * absence was justified.
 */
@inject()
export default class AttendancePurgeService {
  constructor(private files: FileService) {}

  async run(now: DateTime = DateTime.now()) {
    const limit = DateTime.fromISO(schoolTime(undefined, now).day).minus(KEPT_FOR).toISODate()!
    return db.transaction(async (trx) => {
      await this.rememberAnswers(limit, trx)
      const { rowCount: absences } = await trx.rawQuery(REASONS, { limit })
      return {
        absences: Number(absences),
        statements: await this.eraseStatements(limit, trx),
        notices: await this.eraseOld('absence_notices', limit, trx),
        letters: await this.eraseOld('letters', limit, trx),
        offers: await this.eraseOffers(now, trx),
      }
    })
  }

  /**
   * Who refused a lesson is nobody's business once it is over.
   */
  private async eraseOffers(now: DateTime, trx: TransactionClientContract) {
    const { day } = schoolTime(undefined, now)
    const limit = DateTime.fromISO(day).minus(OFFERS_KEPT_FOR).toISODate()!
    const erased = await trx.from('substitution_offers').where('held_on', '<', limit).delete()
    return Number(erased)
  }

  /**
   * Without what the family has written, an absence that it explained would wait for an answer
   */
  private async rememberAnswers(limit: string, trx: TransactionClientContract) {
    const open = await Absence.query({ client: trx })
      .where('heldOn', '<', limit)
      .where({ schoolState: 'open' })
      .whereNot('familyState', 'justified')
      .forUpdate()
    const pupilIds = [...new Set(open.map(({ pupilId }) => pupilId))]
    const said = await findStatements(pupilIds, { from: FIRST_DAY, to: limit }, trx)
    const saidOf = groupBy(said, ({ pupilId }) => pupilId)
    for (const row of open)
      await row.merge({ familyState: familyStateOf(row, saidOf(row.pupilId)) }).save()
  }

  private async eraseStatements(limit: string, trx: TransactionClientContract) {
    const old = await AbsenceStatement.query({ client: trx })
      .where('endsOn', '<', limit)
      .forUpdate()
    for (const { fileId } of old) if (fileId) await this.files.remove(fileId, trx)
    await AbsenceStatement.query({ client: trx })
      .whereIn(
        'id',
        old.map(({ id }) => id)
      )
      .delete()
    return old.length
  }

  private async eraseOld(table: string, limit: string, trx: TransactionClientContract) {
    return Number(await trx.from(table).where('created_at', '<', limit).delete())
  }
}
