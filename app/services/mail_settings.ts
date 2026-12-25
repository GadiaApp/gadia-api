export type MailSecurity = 'starttls' | 'tls' | 'none'

export interface MailServer {
  host: string
  port: number
  security: MailSecurity
  user: string | null
  password: string | null

  /**
   * Address that sends every message
   */
  from: string
}

interface Values {
  host?: string
  port?: number
  security?: MailSecurity
  user?: string
  password?: string
  from?: string
}

const DEFAULT_PORTS: Record<MailSecurity, number> = { starttls: 587, tls: 465, none: 25 }

/**
 * A single address, without any name. Two addresses, or a line break, would
 * send the message to someone else.
 */
export const MAIL_ADDRESS = /^[^\s\p{C}<>(),;:"\\@]+@[^\s\p{C}<>(),;:"\\@]+$/u

export const isMailAddress = (text: string) => text.length <= 254 && MAIL_ADDRESS.test(text)

/**
 * Reads the mail server, that a school may not have. A half of the settings is
 * refused at the start, rather than at the first message. Errors never contain
 * a value.
 */
export function readMailSettings(values: Values): MailServer | null {
  const { host, port, security = 'starttls', user, password, from } = values
  if (!host) {
    if (from || user || password || port) {
      throw new Error('"SMTP_HOST" is missing, with the other settings of the mail server')
    }
    return null
  }
  if (!from || !isMailAddress(from)) {
    throw new Error('"MAIL_FROM" must be an address such as gadia@school.example')
  }
  if (user && !password) throw new Error('"SMTP_PASSWORD" is missing')
  if (password && !user) throw new Error('"SMTP_USER" is missing')
  if (password && security === 'none') {
    throw new Error('"SMTP_SECURITY" must not be "none" with a password: it would be sent in clear')
  }
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65_535)) {
    throw new Error('"SMTP_PORT" must be a port')
  }
  return {
    host,
    port: port ?? DEFAULT_PORTS[security],
    security,
    user: user || null,
    password: password || null,
    from,
  }
}
