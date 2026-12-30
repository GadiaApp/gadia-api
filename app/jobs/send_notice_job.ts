import type { StaffRoleName } from '#models/staff_role'
import BaseJob from '#services/base_job'
import {
  ACCOUNT_NOTICES,
  type AccountNotice,
  roleGivenText,
  signInChangedText,
} from '#services/mail_texts'
import Mailer from '#services/mailer'

type Payload =
  | { to: string; notice: AccountNotice; login: string }
  | { to: string; notice: 'role_given'; role: StaffRoleName }
  | { to: string; notice: 'sign_in_changed' }

function textOf(payload: Payload) {
  if (payload.notice === 'role_given') return roleGivenText(payload.role)
  if (payload.notice === 'sign_in_changed') return signInChangedText()
  return ACCOUNT_NOTICES[payload.notice](payload.login)
}

/**
 * The address is the one of the moment: it may have been replaced since. It is
 * not kept when the message cannot be sent.
 */
export default class SendNoticeJob extends BaseJob<Payload> {
  static options = { removeOnFail: true }

  async handle() {
    const { payload } = this
    await new Mailer().send({ to: payload.to, ...textOf(payload) })
  }
}
