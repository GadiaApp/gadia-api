import { test } from '@japa/runner'
import { readMailSettings } from '#services/mail_settings'

const HOST = { host: 'smtp.lycee.example', from: 'gadia@lycee.example' }

test.group('Mail settings', () => {
  test('are optional', ({ assert }) => {
    assert.isNull(readMailSettings({}))
    assert.isNull(readMailSettings({ host: '', from: '', user: '', password: '' }))
  })

  test('encrypt the connection unless told otherwise', ({ assert }) => {
    assert.deepEqual(readMailSettings(HOST), {
      ...HOST,
      port: 587,
      security: 'starttls',
      user: null,
      password: null,
    })
    assert.equal(readMailSettings({ ...HOST, security: 'tls' })?.port, 465)
    assert.equal(readMailSettings({ ...HOST, security: 'none' })?.port, 25)
    assert.equal(readMailSettings({ ...HOST, port: 2525 })?.port, 2525)
  })

  test('are refused when they are incomplete: {reason}')
    .with([
      { reason: 'no sender', values: { host: HOST.host }, name: 'MAIL_FROM' },
      { reason: 'no server', values: { from: HOST.from }, name: 'SMTP_HOST' },
      { reason: 'a lost password', values: { password: 'secret' }, name: 'SMTP_HOST' },
      { reason: 'no password', values: { ...HOST, user: 'gadia' }, name: 'SMTP_PASSWORD' },
      { reason: 'no user', values: { ...HOST, password: 'secret' }, name: 'SMTP_USER' },
      {
        reason: 'a password in clear',
        values: { ...HOST, user: 'gadia', password: 'secret', security: 'none' as const },
        name: 'SMTP_SECURITY',
      },
      {
        reason: 'a sender with a name',
        values: { ...HOST, from: 'Gadia <gadia@lycee.example>' },
        name: 'MAIL_FROM',
      },
      {
        reason: 'a sender on two lines',
        values: { ...HOST, from: 'gadia@lycee.example\nBcc: x@y.example' },
        name: 'MAIL_FROM',
      },
      { reason: 'an impossible port', values: { ...HOST, port: 70_000 }, name: 'SMTP_PORT' },
    ])
    .run(({ assert }, { values, name }) => {
      let message = ''
      try {
        readMailSettings(values)
      } catch (error) {
        message = (error as Error).message
      }
      assert.include(message, `"${name}"`)
      assert.notInclude(message, 'secret')
    })
})
