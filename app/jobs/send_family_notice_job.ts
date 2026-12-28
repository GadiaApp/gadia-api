import db from '@adonisjs/lucid/services/db'
import { addressToWarn } from '#services/absences/warn_families'
import BaseJob from '#services/base_job'
import { familyNoticeText } from '#services/mail_texts'
import Mailer from '#services/mailer'

interface Payload {
  recipientId: string
  absenceIds: string[]
}

/**
 * Tells a guardian that something waits for them in Gadia. Their address is read when the mail
 * leaves, and is never kept with the job.
 */
export default class SendFamilyNoticeJob extends BaseJob<Payload> {
  static options = { removeOnFail: true }

  async handle() {
    const { recipientId, absenceIds } = this.payload
    const to = await addressToWarn(recipientId, absenceIds, db.connection())
    if (to) await new Mailer().send({ to, ...familyNoticeText() })
  }
}
