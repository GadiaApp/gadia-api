import type { StaffRoleName } from '#models/staff_role'
import BaseJob from '#services/base_job'
import { ACCOUNT_NOTICES, type AccountNotice, roleGivenText } from '#services/mail_texts'
import Mailer from '#services/mailer'

type Payload =
  | { to: string; notice: AccountNotice; login: string }
  | { to: string; notice: 'role_given'; role: StaffRoleName }

/**
 * The address is the one of the moment: it may have been replaced since. It is
 * not kept when the message cannot be sent.
 */
export default class SendNoticeJob extends BaseJob<Payload> {
  static options = { removeOnFail: true }

  async handle() {
    const { payload } = this
    const text =
      payload.notice === 'role_given'
        ? roleGivenText(payload.role)
        : ACCOUNT_NOTICES[payload.notice](payload.login)
    await new Mailer().send({ to: payload.to, ...text })
  }
}
