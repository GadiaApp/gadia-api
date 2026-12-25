import { BaseCommand, flags } from '@adonisjs/core/ace'
import Mailer, { MailNotSent } from '#services/mailer'

export default class MailCheck extends BaseCommand {
  static commandName = 'mail:check'
  static description = 'Check the mail server, and send a message when an address is given'
  static options = { startApp: true }

  @flags.string({ description: 'Address that receives the message' })
  declare to?: string

  async run() {
    try {
      await this.check(new Mailer())
    } catch (error) {
      if (!(error instanceof MailNotSent)) throw error
      throw new Error(`${error.reason}: ${error.detail.replace(/\s+/g, ' ')}`)
    }
    this.logger.log('OK')
  }

  private async check(mailer: Mailer) {
    if (!this.to) return mailer.check()
    await mailer.send({
      to: this.to,
      subject: 'Essai de Gadia',
      text: 'Bonjour,\n\nCe message confirme que Gadia peut envoyer des e-mails.\n',
    })
  }
}
