import { args, BaseCommand } from '@adonisjs/core/ace'
import db from '@adonisjs/lucid/services/db'
import { SERVER } from '#contracts/logs'
import Account from '#models/account'
import AccountManager from '#services/account_manager'
import { normalizeLogin } from '#services/login_name'

export default class AccountMfaRemove extends BaseCommand {
  static commandName = 'account:mfa:remove'
  static description = 'Remove the second step of an account, when the phone is lost'
  static options = { startApp: true }

  @args.string({ description: 'Login of the account, such as helene.dupont' })
  declare login: string

  async run() {
    const account = await Account.findBy('login', normalizeLogin(this.login))
    if (!account) throw new Error('No account has this login')

    await db.transaction((trx) =>
      new AccountManager(SERVER, trx).removeSecondStep(account.personId)
    )
    this.logger.success(`${account.login} signs in with the password only`)
  }
}
