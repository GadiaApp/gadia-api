import { once } from 'node:events'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { createServer as createTlsServer, setDefaultCACertificates, TLSSocket } from 'node:tls'
import type { TestContext } from '@japa/runner/core'
import mail from '#config/mail'
import { createCertificate } from '#tests/helpers/tls_database'

export const SMTP_PASSWORD = `it's a $ecret "phrase"`

interface Received {
  from: string
  to: string[]
  subject: string
  text: string
  source: string
  isEncrypted: boolean
}

interface Options {
  /**
   * How the connection is encrypted
   */
  security?: 'none' | 'starttls' | 'tls'

  /**
   * Answer to every recipient, such as "550 Unknown user"
   */
  refusal?: string

  /**
   * A certificate that nobody knows is presented
   */
  isTrusted?: boolean
}

/**
 * Text of a header or of a body, as the reader sees it
 */
const decodeWords = (text: string) =>
  text.replace(/\r\n[ \t]+/g, ' ').replace(/=\?utf-8\?([bq])\?(.*?)\?=\s?/gi, (_, kind, value) => {
    if (kind.toLowerCase() === 'b') return Buffer.from(value, 'base64').toString('utf8')
    return decodeQuoted(value.replace(/_/g, ' '))
  })

function decodeQuoted(text: string) {
  const bytes = text
    .replace(/=\r\n/g, '')
    .replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
  return Buffer.from(bytes, 'latin1').toString('utf8')
}

function decodeBody(headers: string, body: string) {
  if (/^content-transfer-encoding: base64/im.test(headers)) {
    return Buffer.from(body, 'base64').toString('utf8')
  }
  return /^content-transfer-encoding: quoted-printable/im.test(headers) ? decodeQuoted(body) : body
}

/**
 * Small mail server: it speaks real SMTP, keeps what it receives and sends
 * nothing.
 */
export async function startSmtpServer(
  cleanup: TestContext['cleanup'],
  { security = 'none', refusal, isTrusted = true }: Options = {}
) {
  const messages: Received[] = []
  const logins: { user: string; password: string }[] = []
  const sockets = new Set<Socket>()
  const certificate = security === 'none' ? null : createCertificate('DNS:localhost')

  const talk = (socket: Socket, isEncrypted: boolean, isGreeted = false) => {
    sockets.add(socket)
    socket.on('error', () => socket.destroy())
    let buffer = ''
    let from = ''
    let to: string[] = []
    let isReadingData = false
    const say = (line: string) => socket.write(`${line}\r\n`)

    const readMessage = (source: string) => {
      const [headers, ...rest] = source.split('\r\n\r\n')
      const subject = decodeWords(headers.match(/^subject: ((?:.*(?:\r\n[ \t])?)*)/im)?.[1] ?? '')
      const text = decodeBody(headers, rest.join('\r\n\r\n')).replace(/\r\n/g, '\n')
      messages.push({ from, to, subject, text, source, isEncrypted })
      from = ''
      to = []
    }

    const answer = (line: string) => {
      const command = line.toUpperCase()
      if (command.startsWith('EHLO')) {
        say('250-localhost')
        if (security === 'starttls' && !isEncrypted) say('250-STARTTLS')
        return say('250 AUTH PLAIN')
      }
      if (command === 'STARTTLS') {
        if (security !== 'starttls') return say('502 Unknown command')
        say('220 Ready')
        socket.removeAllListeners('data')
        return talk(new TLSSocket(socket, { isServer: true, ...certificate! }), true, true)
      }
      if (command.startsWith('AUTH PLAIN')) {
        const [, user, password] = Buffer.from(line.slice(11), 'base64').toString().split('\0')
        logins.push({ user, password })
        return say(password === SMTP_PASSWORD ? '235 Welcome' : `535 Refused for ${password}`)
      }
      if (command.startsWith('MAIL FROM')) from = line.match(/<(.*?)>/)![1]
      if (command.startsWith('RCPT TO')) {
        if (refusal) return say(refusal)
        to.push(line.match(/<(.*?)>/)![1])
      }
      if (command === 'DATA') {
        isReadingData = true
        return say('354 Go on')
      }
      if (command === 'QUIT') {
        say('221 Bye')
        return socket.end()
      }
      return say('250 OK')
    }

    const read = () => {
      const end = isReadingData ? '\r\n.\r\n' : '\r\n'
      const index = buffer.indexOf(end)
      if (index === -1) return
      const part = buffer.slice(0, index)
      buffer = buffer.slice(index + end.length)
      if (isReadingData) {
        isReadingData = false
        readMessage(part)
        say('250 Kept')
      } else {
        answer(part)
      }
      read()
    }
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1')
      read()
    })
    if (!isGreeted) say('220 localhost')
  }

  const server =
    security === 'tls'
      ? createTlsServer(certificate!, (socket) => talk(socket, true))
      : createServer((socket) => talk(socket, false))
  server.on('tlsClientError', () => {})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  if (certificate) setDefaultCACertificates(isTrusted ? [certificate.ca] : [])

  const stop = () => {
    for (const socket of sockets) socket.destroy()
    server.close()
  }
  cleanup(stop)
  const { port } = server.address() as AddressInfo
  const settings = {
    host: 'localhost',
    port,
    security,
    user: null,
    password: null,
    from: 'gadia@lycee.example',
  }
  return { port, settings, messages, logins, stop }
}

/**
 * Makes the application use a mail server until the end of the test
 */
export async function useMail(cleanup: TestContext['cleanup'], options?: Options) {
  const server = await startSmtpServer(cleanup, options)
  mail.server = server.settings
  cleanup(() => {
    mail.server = null
  })
  return server
}
