import { inspect } from 'node:util'
import { test } from '@japa/runner'
import ace from '@adonisjs/core/services/ace'
import testUtils from '@adonisjs/core/services/test_utils'
import mail from '#config/mail'
import type { MailServer } from '#services/mail_settings'
import SchoolSettings from '#models/school_settings'
import Mailer from '#services/mailer'
import { TestBrowser } from '#tests/helpers/browser'
import { startSilentServer } from '#tests/helpers/silent_server'
import { SMTP_PASSWORD, startSmtpServer, useMail } from '#tests/helpers/smtp_server'

const MESSAGE = {
  to: 'paul@famille.example',
  subject: 'Votre mot de passe a été changé',
  text: 'Bonjour,\n\nÀ bientôt.\n',
}

async function failure(server: MailServer, message = MESSAGE) {
  try {
    await new Mailer(server).send(message)
    return null
  } catch (error) {
    return error as Error & { reason: string; detail: string }
  }
}

test.group('Mailer', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('sends a text in the name of the school', async ({ assert, cleanup }) => {
    const { settings, messages } = await startSmtpServer(cleanup)
    await new Mailer(settings).send(MESSAGE)
    await SchoolSettings.create({ name: 'Lycée Jean Moulin' })
    await new Mailer(settings).send(MESSAGE)

    const [first, second] = messages
    assert.deepEqual(first.to, ['paul@famille.example'])
    assert.equal(first.from, 'gadia@lycee.example')
    assert.equal(first.subject, MESSAGE.subject)
    assert.include(first.text, 'À bientôt.')
    assert.match(first.source, /^From: Gadia <gadia@lycee\.example>/m)
    assert.match(first.source, /^Auto-Submitted: auto-generated/m)
    assert.notMatch(first.source, /nodemailer/i)
    assert.match(second.source, /^From: =\?UTF-8\?.*<gadia@lycee\.example>/im)
  })

  test('encrypts the connection with {security} and signs in')
    .with([{ security: 'starttls' as const }, { security: 'tls' as const }])
    .run(async ({ assert, cleanup }, { security }) => {
      const { settings, messages, logins } = await startSmtpServer(cleanup, { security })
      await new Mailer({ ...settings, user: 'gadia', password: SMTP_PASSWORD }).send(MESSAGE)
      assert.isTrue(messages[0].isEncrypted)
      assert.deepEqual(logins, [{ user: 'gadia', password: SMTP_PASSWORD }])
    })

  test('refuses an unknown certificate with {security}')
    .with([{ security: 'starttls' as const }, { security: 'tls' as const }])
    .run(async ({ assert, cleanup }, { security }) => {
      const server = await startSmtpServer(cleanup, { security, isTrusted: false })
      const error = await failure({ ...server.settings, user: 'gadia', password: SMTP_PASSWORD })
      assert.equal(error?.reason, 'certificate')
      assert.isEmpty(server.logins)
      assert.isEmpty(server.messages)
    })

  test('refuses a server that does not encrypt', async ({ assert, cleanup }) => {
    const server = await startSmtpServer(cleanup)
    const error = await failure({ ...server.settings, security: 'starttls' })
    assert.equal(error?.reason, 'encryption')
    assert.isEmpty(server.messages)
  })

  test('never shows the password nor the address in an error', async ({ assert, cleanup }) => {
    const { settings } = await startSmtpServer(cleanup, { security: 'tls' })
    const wrong = await failure({ ...settings, user: 'gadia', password: 'wrong-secret' })
    assert.equal(wrong?.reason, 'credentials')
    assert.notInclude(inspect(wrong, { depth: 9, showHidden: true }), 'wrong-secret')

    const refusing = await startSmtpServer(cleanup, { refusal: '550 paul@famille.example unknown' })
    const refused = await failure(refusing.settings)
    assert.equal(refused?.reason, 'recipient')
    const { stack, message } = refused!
    assert.notInclude(`${stack}${message}`, 'paul@famille.example')
  })

  test('tells when nothing answers', async ({ assert, cleanup }) => {
    const { settings, stop } = await startSmtpServer(cleanup)
    stop()
    const closed = await failure(settings)
    assert.equal(closed?.reason, 'connection')

    const silent = await startSilentServer()
    cleanup(silent.stop)
    const started = Date.now()
    const slow = new Mailer({ ...settings, port: silent.port }, 300)
    await assert.rejects(() => slow.send(MESSAGE))
    assert.isBelow(Date.now() - started, 5000)
  })

  test('sends to a single address', async ({ assert, cleanup }) => {
    const { settings, messages } = await startSmtpServer(cleanup)
    for (const to of [
      'paul@famille.example, eve@mal.example',
      'paul@famille.example\r\nBcc: eve@mal.example',
      'Paul <paul@famille.example>',
      '',
    ]) {
      const error = await failure(settings, { ...MESSAGE, to })
      assert.equal(error?.reason, 'recipient', to)
    }
    await new Mailer(settings).send({ ...MESSAGE, subject: 'Un\r\nBcc: eve@mal.example' })
    assert.lengthOf(messages, 1)
    assert.notMatch(messages[0].source, /^Bcc:/im)
  })
})

test.group('Mail | settings', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('tell the screens whether mail can be sent', async ({ client, assert, cleanup }) => {
    const read = async () => {
      const response = await new TestBrowser(client).send('GET', '/api/school')
      return response.body().data.canSendMail
    }
    assert.isFalse(await read())
    await useMail(cleanup)
    assert.isTrue(await read())
  })

  test('are checked from the server', async ({ assert, cleanup }) => {
    const missing = await ace.exec('mail:check', [])
    missing.assertFailed()
    assert.match(missing.error.message, /No mail server/)

    const { settings, messages } = await useMail(cleanup, { security: 'tls' })
    const quiet = await ace.exec('mail:check', [])
    quiet.assertSucceeded()
    assert.isEmpty(messages)

    const sent = await ace.exec('mail:check', ['--to=karim@lycee.example'])
    sent.assertSucceeded()
    assert.deepEqual(messages[0].to, ['karim@lycee.example'])

    mail.server = { ...settings, user: 'gadia', password: 'wrong-secret' }
    const wrong = await ace.exec('mail:check', [])
    wrong.assertFailed()
    assert.match(wrong.error.message, /^credentials: /)
    assert.notInclude(wrong.error.message, 'wrong-secret')
  })
})
