import db from '@adonisjs/lucid/services/db'
import BaseJob from '#services/base_job'
import { familyNoticeText } from '#services/mail_texts'
import Mailer from '#services/mailer'
import { addressOf } from '#services/pupil_record/warn'

interface Payload {
  recipientId: string
  pupilIds: string[]
}

/**
 * Tells a guardian that something waits for them in Gadia, without saying what. The address is
 * read when the mail leaves, and is never kept with the job.
 */
export default class SendRecordNoticeJob extends BaseJob<Payload> {
  static options = { removeOnFail: true }

  async handle() {
    const { recipientId, pupilIds } = this.payload
    const to = await addressOf(recipientId, pupilIds, db.connection())
    if (to) await new Mailer().send({ to, ...familyNoticeText() })
  }
}
