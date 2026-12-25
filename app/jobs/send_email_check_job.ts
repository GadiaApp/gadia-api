import BaseJob from '#services/base_job'
import { sendCheck } from '#services/email_checks'

interface Payload {
  checkId: string
}

/**
 * The code is made here and not before: the queue never contains it.
 */
export default class SendEmailCheckJob extends BaseJob<Payload> {
  async handle() {
    await sendCheck(this.payload.checkId)
  }
}
