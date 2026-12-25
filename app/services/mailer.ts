import { createTransport } from 'nodemailer'
import mail from '#config/mail'
import security from '#config/security'
import { isMailAddress, type MailServer } from '#services/mail_settings'
import SchoolIdentity from '#services/school_identity'

export interface Message {
  to: string
  subject: string
  text: string
}

type Reason =
  | 'unset'
  | 'connection'
  | 'certificate'
  | 'encryption'
  | 'credentials'
  | 'recipient'
  | 'refused'

const TIMEOUT_MS = 10_000

/**
 * Tells why a message was not sent. The answer of the server often contains the
 * address of the person: it is kept apart from the message, which goes to the
 * logs.
 */
export class MailNotSent extends Error {
  readonly #detail: string

  constructor(
    readonly reason: Reason,
    detail = ''
  ) {
    super(`The mail was not sent: ${reason}`)
    this.#detail = detail
  }

  get detail() {
    return this.#detail
  }
}

interface SmtpError extends Error {
  code?: string
  responseCode?: number
}

function reasonOf({ code, message }: SmtpError): Reason {
  if (code === 'EAUTH') return 'credentials'
  if (/certificate|altnames|self.signed/i.test(message)) return 'certificate'
  if (code === 'ETLS' || /STARTTLS|wrong version number/i.test(message)) return 'encryption'
  if (code === 'EENVELOPE') return 'recipient'
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS'].includes(code ?? '')) return 'connection'
  return 'refused'
}

/**
 * Sends texts through the mail server of the school. The routes never call it:
 * a slow server would slow them down. The worker does.
 */
export default class Mailer {
  constructor(
    private server: MailServer | null = mail.server,
    private timeout = TIMEOUT_MS
  ) {}

  get isReady() {
    return this.server !== null
  }

  async send({ to, subject, text }: Message) {
    if (!isMailAddress(to)) throw new MailNotSent('recipient', 'This is not a single address')

    const { name } = await new SchoolIdentity().read()
    await this.withServer((transport, { from }) =>
      transport.sendMail({
        from: { name: name ?? 'Gadia', address: from },
        to: { name: '', address: to },
        subject,
        text,
        headers: { 'Auto-Submitted': 'auto-generated' },
        xMailer: false,
        disableFileAccess: true,
        disableUrlAccess: true,
      })
    )
  }

  /**
   * Connects and signs in, without sending anything
   */
  async check() {
    await this.withServer((transport) => transport.verify())
  }

  private async withServer(
    use: (transport: ReturnType<typeof this.connect>, server: MailServer) => Promise<unknown>
  ) {
    const { server } = this
    if (!server) throw new MailNotSent('unset', 'No mail server is set')

    const transport = this.connect(server)
    try {
      await use(transport, server)
    } catch (error) {
      const { message } = error as Error
      const isSafe = !server.password || !message.includes(server.password)
      throw new MailNotSent(reasonOf(error as SmtpError), isSafe ? message : '')
    } finally {
      transport.close()
    }
  }

  private connect({ host, port, security: mode, user, password }: MailServer) {
    return createTransport({
      name: security.mfa.host.replace(/:\d+$/, ''),
      host,
      port,
      secure: mode === 'tls',
      requireTLS: mode === 'starttls',
      ignoreTLS: mode === 'none',
      auth: user && password ? { user, pass: password } : undefined,
      connectionTimeout: this.timeout,
      greetingTimeout: this.timeout,
      socketTimeout: this.timeout,
      dnsTimeout: this.timeout,
    })
  }
}
