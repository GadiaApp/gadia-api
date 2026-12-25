import { BaseCommand } from '@adonisjs/core/ace'
import { today } from '#services/calendar'
import { listAdmins } from '#services/server_admins'

export default class AdminList extends BaseCommand {
  static commandName = 'admin:list'
  static description = 'Show the login and the state of each administrator'
  static options = { startApp: true }

  async run() {
    for (const { login, status } of await listAdmins(today())) {
      this.logger.log(`${login} ${status}`)
    }
  }
}
