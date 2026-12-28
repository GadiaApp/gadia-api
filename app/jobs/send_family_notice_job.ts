import db from '@adonisjs/lucid/services/db'
import { addressToWarn } from '#services/absences/warn_families'
import BaseJob from '#services/base_job'
import { nextMorning } from '#services/disconnection'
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

  /**
   * Plans the mail for now, or for the next working morning
   */
  static plan(payload: Payload) {
    const morning = nextMorning()
    const job = this.dispatch(payload)
    return morning ? job.in(`${Math.ceil(morning.diffNow('seconds').seconds)}s`) : job
  }

  /**
   * A mail that is late can reach the evening: it waits for the morning again
   */
  async handle() {
    if (nextMorning()) {
      await SendFamilyNoticeJob.plan(this.payload)
      return
    }
    const { recipientId, absenceIds } = this.payload
    const to = await addressToWarn(recipientId, absenceIds, db.connection())
    if (to) await new Mailer().send({ to, ...familyNoticeText() })
  }
}
