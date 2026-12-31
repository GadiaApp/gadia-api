import { BaseCommand, flags } from '@adonisjs/core/ace'
import { today } from '#services/calendar'
import { checkProvider, listProviders } from '#services/sign_in_methods/identity_providers'
import { describeSpaces } from '#services/sign_in_methods/space_settings'

/**
 * Read by the `gadia` command: one line for each provider, then one for each space. The name of a
 * provider comes last, because it can hold spaces.
 */
export default class SignInShow extends BaseCommand {
  static commandName = 'sign_in:show'
  static description = 'Show how people come into Gadia, and try the identity providers'
  static options = { startApp: true }

  @flags.boolean({ description: 'Try each provider that is on' })
  declare check: boolean

  async run() {
    for (const { id, name, issuer, clientId, isActive, isReadable } of await listProviders()) {
      const isTried = isActive && isReadable && this.check
      const state = isTried ? await checkProvider({ id, issuer, clientId }) : 'unchecked'
      const shown = isReadable ? state : 'secret'
      this.logger.log(`provider ${isActive ? 'on' : 'off'} ${shown} ${name}`)
    }
    for (const { role, isGadiaAllowed, providerIds } of await describeSpaces(today())) {
      this.logger.log(`space ${role} ${isGadiaAllowed ? 'gadia' : '-'} ${providerIds.length}`)
    }
  }
}
