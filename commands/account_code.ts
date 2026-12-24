import { args, BaseCommand } from '@adonisjs/core/ace'
import Account from '#models/account'
import ActivationService from '#services/activation_service'
import { normalizeLogin } from '#services/login_name'

export default class AccountCode extends BaseCommand {
  static commandName = 'account:code'
  static description = 'Give an account a new code, to choose a password'
  static options = { startApp: true }

  @args.string({ description: 'Login of the account, such as helene.dupont' })
  declare login: string

  async run() {
    const account = await Account.findBy('login', normalizeLogin(this.login))
    if (!account) throw new Error('No account has this login')
    if (account.status === 'disabled') throw new Error('This account is disabled')

    const [{ login, code }] = await new ActivationService().issue([account.id])
    this.logger.log(`Login: ${login}`)
    this.logger.log(`Code: ${code}`)
  }
}
