import { args, BaseCommand } from '@adonisjs/core/ace'
import db from '@adonisjs/lucid/services/db'
import { SERVER } from '#contracts/logs'
import type { Role } from '#contracts/session'
import { SPACES } from '#contracts/sign_in'
import { today } from '#services/calendar'
import { openToGadia } from '#services/sign_in_methods/space_settings'

/**
 * Way back in when an identity provider fails and nobody can reach the settings. It only adds the
 * Gadia account: the providers stay, and the settings take it back.
 */
export default class SignInOpen extends BaseCommand {
  static commandName = 'sign_in:open'
  static description = 'Let Gadia accounts open some spaces again'
  static options = { startApp: true }

  @args.spread({ description: 'Roles whose space opens, such as guardian' })
  declare roles: string[]

  async run() {
    const roles = SPACES.filter((role): role is Role => this.roles.includes(role))
    if (roles.length < new Set(this.roles).size) throw new Error('Unknown space')
    const opened = await db.transaction((trx) => openToGadia(roles, SERVER, today(), trx))
    for (const { role, withoutPassword } of opened) {
      this.logger.log(`opened ${role} ${withoutPassword}`)
    }
  }
}
