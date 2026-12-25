import { BaseCommand, flags } from '@adonisjs/core/ace'
import { today } from '#services/calendar'
import { createAdmin } from '#services/server_admins'
import { newAdminValidator } from '#validators/staff'

export default class AdminCreate extends BaseCommand {
  static commandName = 'admin:create'
  static description = 'Create an administrator and show the code to choose a password'
  static options = { startApp: true }

  @flags.string({ description: 'First name', required: true })
  declare firstName: string

  @flags.string({ description: 'Last name', required: true })
  declare lastName: string

  @flags.boolean({ description: 'Create one more when there is an administrator already' })
  declare evenIfOne: boolean

  async run() {
    const { firstName, lastName } = this
    const person = await newAdminValidator.validate({ firstName, lastName })
    const created = await createAdmin(person, today(), this.evenIfOne ?? false)
    if (!created) throw new Error('This school already has an administrator')

    this.logger.log(`Login: ${created.login}`)
    this.logger.log(`Code: ${created.code}`)
  }
}
