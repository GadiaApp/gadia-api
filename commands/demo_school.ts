import { BaseCommand } from '@adonisjs/core/ace'
import { today } from '#services/calendar'
import { saveDemoSchool } from '#services/demo_school/save'

export default class DemoSchool extends BaseCommand {
  static commandName = 'demo:school'
  static description = 'Create a fictional school of 600 pupils, for development only'
  static options = { startApp: true }

  async run() {
    if (this.app.inProduction) throw new Error('The fictional school is refused in production')

    const accounts = await saveDemoSchool(today())
    const table = this.ui.table().head(['Login', 'Person'])
    for (const { login, label } of accounts) table.row([login, label])
    table.render()
  }
}
