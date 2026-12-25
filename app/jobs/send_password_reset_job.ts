import { DateTime } from 'luxon'
import BaseJob from '#services/base_job'
import { sendPasswordLink } from '#services/password_links'

interface Payload {
  /**
   * Missing for an unknown login: the job then does nothing, but the request
   * took the same time
   */
  accountId: string | null
  requestedAt: string
}

export default class SendPasswordResetJob extends BaseJob<Payload> {
  async handle() {
    const { accountId, requestedAt } = this.payload
    await sendPasswordLink(accountId, DateTime.fromISO(requestedAt))
  }
}
