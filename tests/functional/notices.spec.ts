import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import type Person from '#models/person'
import SecurityEvent from '#models/security_event'
import { codeAt } from '#services/totp'
import { PASSWORD } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { listJobs, runJobs } from '#tests/helpers/jobs'
import { breakLog, listKinds } from '#tests/helpers/logs'
import { onSchoolDay } from '#tests/helpers/school_day'
import { currentStep, protectPerson } from '#tests/helpers/second_step'
import { codeOfSheet, useSheet } from '#tests/helpers/sheets'
import { signInAs } from '#tests/helpers/signed_in'
import { useMail } from '#tests/helpers/smtp_server'

async function giveAddress({ id }: Person, address: string, days = 8) {
  const account = await Account.findByOrFail('personId', id)
  const recoveryEmailVerifiedAt = DateTime.now().minus({ days })
  return account.merge({ recoveryEmail: address, recoveryEmailVerifiedAt }).save()
}

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const browser = await signInAs(client, school.marc.id)
  const account = await giveAddress(school.marc, 'marc@famille.example')
  return { ...school, browser, account }
}

const signIn = (browser: TestBrowser, login: string) =>
  browser.send('POST', '/api/auth/login', { login, password: PASSWORD })

test.group('Notices | about an account', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('tell a new password', async ({ client, assert, cleanup }) => {
    const { browser } = await setup(client)
    const mail = await useMail(cleanup)
    const change = (currentPassword: string) =>
      browser.send('POST', '/api/account/password', {
        currentPassword,
        newPassword: 'encore une autre phrase',
      })
    await change('wrong')
    assert.isEmpty(await listJobs())
    await change(PASSWORD)
    await runJobs()
    assert.lengthOf(mail.messages, 1)
    const [{ to, subject, text }] = mail.messages
    assert.deepEqual(to, ['marc@famille.example'])
    assert.equal(subject, 'Votre mot de passe a été changé')
    assert.include(text, 'marc.martin')
  })

  test('tell a password chosen with a link', async ({ client, assert, cleanup }) => {
    const { account } = await setup(client)
    const mail = await useMail(cleanup)
    await new TestBrowser(client).send('POST', '/api/auth/password/forgotten', {
      login: account.login,
    })
    await runJobs()
    const token = new URL(mail.messages[0].text.match(/http\S+/)![0]).hash.slice(1)
    await new TestBrowser(client).send('POST', '/api/auth/password/reset', {
      token,
      password: 'encore une autre phrase',
    })
    await runJobs()
    assert.equal(mail.messages.at(-1)!.subject, 'Votre mot de passe a été changé')
  })

  test('tell a second step and new backup codes', async ({ client, assert, cleanup }) => {
    const { browser } = await setup(client)
    const mail = await useMail(cleanup)
    const started = await browser.send('POST', '/api/account/mfa')
    const code = codeAt(started.body().data.secret, currentStep())
    const added = await browser.send('POST', '/api/account/mfa/confirm', { code })
    added.assertStatus(200)
    const renewed = await browser.send('POST', '/api/account/mfa/backup-codes')
    renewed.assertStatus(200)
    await runJobs()
    assert.sameMembers(
      mail.messages.map(({ subject }) => subject),
      ['La double authentification a été ajoutée', 'De nouveaux codes de secours ont été créés']
    )
  })

  test('tell the end of the second step, whoever ends it', async ({ client, assert, cleanup }) => {
    const { browser, marc } = await setup(client)
    const mail = await useMail(cleanup)
    const { browser: cpe } = await signInStaff(client, 'school_life')
    await protectPerson(marc.id)
    await browser.send('DELETE', '/api/account/mfa')
    await protectPerson(marc.id)
    await cpe.send('DELETE', `/api/people/${marc.id}/account/mfa`)
    await runJobs()
    assert.deepEqual(
      mail.messages.map(({ subject }) => subject),
      Array.from({ length: 2 }, () => 'La double authentification a été retirée')
    )
  })

  test('tell the former address that it was replaced', async ({ client, assert, cleanup }) => {
    const { browser } = await setup(client)
    const mail = await useMail(cleanup)
    await browser.send('POST', '/api/account/recovery-email', { address: 'eve@mal.example' })
    await runJobs()
    const code = mail.messages[0].text.match(/\d{3} \d{3}/)![0]
    await browser.send('POST', '/api/account/recovery-email/confirm', { code })
    await runJobs()
    assert.lengthOf(mail.messages, 2)
    const { to, subject } = mail.messages[1]
    assert.deepEqual(to, ['marc@famille.example'])
    assert.equal(subject, 'Votre adresse de récupération a été retirée')
  })

  test('tell the address that a sheet erases', async ({ client, assert, cleanup }) => {
    const { account } = await setup(client)
    const mail = await useMail(cleanup)
    const { browser: cpe } = await signInStaff(client, 'school_life')
    await useSheet(client, await codeOfSheet(cpe, account))
    await runJobs()
    assert.deepEqual(
      mail.messages.map(({ to }) => to),
      [['marc@famille.example']]
    )
  })

  test('are not sent when the change fails', async ({ client, assert, cleanup }) => {
    const { browser } = await setup(client)
    await useMail(cleanup)
    await breakLog('security_events', cleanup)
    await browser.send('DELETE', '/api/account/recovery-email')
    assert.isEmpty(await listJobs())
  })

  test('are not prepared without a mail server or an address', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, remi } = await setup(client)
    await browser.send('DELETE', '/api/account/recovery-email')
    const other = await signInAs(client, remi.id)
    await useMail(cleanup)
    const change = { currentPassword: PASSWORD, newPassword: 'encore une autre phrase' }
    await other.send('POST', '/api/account/password', change)
    assert.isEmpty(await listJobs())
  })
})

test.group('Notices | password without the code', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  async function start(client: ApiClient) {
    const found = await setup(client)
    const second = await protectPerson(found.marc.id)
    return { ...found, second, thief: new TestBrowser(client) }
  }

  test('warn the person once a day, and are all in the log', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { account, marc, thief } = await start(client)
    const mail = await useMail(cleanup)
    await signIn(thief, account.login)
    await signIn(thief, account.login)
    await runJobs()
    assert.lengthOf(mail.messages, 1)
    assert.equal(mail.messages[0].subject, 'Votre mot de passe a été utilisé sans le code')
    const events = () => SecurityEvent.query().where('kind', 'second_step_abandoned')
    const [event] = await events()
    assert.lengthOf(await events(), 2)
    assert.equal(event.personId, marc.id)
    assert.isNotNull(event.address)

    await events().update({ createdAt: DateTime.now().minus({ hours: 25 }).toJSDate() })
    await signIn(thief, account.login)
    await runJobs()
    assert.lengthOf(mail.messages, 2)
  })

  test('cannot silence the next mail by trying every day', async ({ client, assert, cleanup }) => {
    const { account, thief } = await start(client)
    const mail = await useMail(cleanup)
    const age = (hours: number) =>
      db.rawQuery(`update security_events set created_at = created_at - interval '${hours} hours'`)
    for (let index = 0; index < 4; index++) {
      await signIn(thief, account.login)
      await runJobs()
      await age(13)
    }
    assert.lengthOf(mail.messages, 2)
  })

  test('send the mail once there is an address', async ({ client, assert, cleanup }) => {
    const { account, thief } = await start(client)
    const mail = await useMail(cleanup)
    await account.merge({ recoveryEmail: null }).save()
    await signIn(thief, account.login)
    await runJobs()
    await account.merge({ recoveryEmail: 'marc@famille.example' }).save()
    await signIn(thief, account.login)
    await runJobs()
    assert.lengthOf(mail.messages, 1)
  })

  test('are told from the computer of the family', async ({ client, assert, cleanup }) => {
    const { account, browser, remi } = await start(client)
    const mail = await useMail(cleanup)
    await signInAs(client, remi.id)
    const { login } = await Account.findByOrFail('personId', remi.id)
    await signIn(browser, login)
    await signIn(browser, account.login)
    await runJobs()
    assert.lengthOf(mail.messages, 1)
  })

  test('are seen when the thief signs out', async ({ client, assert, cleanup }) => {
    const { account, thief } = await start(client)
    const mail = await useMail(cleanup)
    await signIn(thief, account.login)
    await thief.send('POST', '/api/auth/logout')
    await runJobs()
    assert.lengthOf(mail.messages, 1)
  })

  test('are seen without a mail server', async ({ client, assert }) => {
    const { account, thief, browser } = await start(client)
    await signIn(thief, account.login)
    await runJobs()
    assert.include(await listKinds(), 'second_step_abandoned')
    const response = await browser.send('GET', '/api/account/events')
    const kinds = response.body().data.events.map(({ kind }: { kind: string }) => kind)
    assert.include(kinds, 'second_step_abandoned')
  })

  test('are not told when the code is given', async ({ client, assert, cleanup }) => {
    const { account, second } = await start(client)
    const mail = await useMail(cleanup)
    const owner = new TestBrowser(client)
    await signIn(owner, account.login)
    const entered = await owner.send('POST', '/api/auth/mfa/code', { code: second.code() })
    entered.assertStatus(200)
    await runJobs()
    assert.isEmpty(mail.messages)
    assert.notInclude(await listKinds(), 'second_step_abandoned')
  })

  test('are only in the log from the browser of the person', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { account, browser } = await start(client)
    const mail = await useMail(cleanup)
    await signIn(browser, account.login)
    await runJobs()
    assert.isEmpty(mail.messages)
    assert.include(await listKinds(), 'second_step_abandoned')
  })

  test('wait for the end of the time given to type the code', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { account, thief } = await start(client)
    await useMail(cleanup)
    await signIn(thief, account.login)
    const [{ startsAt }] = await listJobs()
    assert.isAtLeast(startsAt, Date.now() + 10 * 60_000)
  })
})

test.group('Notices | role given', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('goes to the management, but not to who gave it', async ({ client, assert, cleanup }) => {
    const { remi, martin } = await createFamilies()
    const admin = await signInStaff(client, 'admin')
    const manager = await signInStaff(client, 'management')
    const cpe = await signInStaff(client, 'school_life')
    await signInAs(client, martin.id)
    await giveAddress(admin.person, 'admin@lycee.example')
    await giveAddress(manager.person, 'direction@lycee.example')
    await giveAddress(cpe.person, 'cpe@lycee.example')
    await giveAddress(martin, 'martin@lycee.example')
    const mail = await useMail(cleanup)

    const give = (personId: string, role: string) =>
      admin.browser.send('POST', '/api/staff', { personId, role, from: '2026-10-01' })
    await give(remi.id, 'school_life')
    await runJobs()
    assert.deepEqual(
      mail.messages.map(({ to }) => to),
      [['direction@lycee.example']]
    )
    const [{ text }] = mail.messages
    assert.include(text, 'vie scolaire')
    assert.notInclude(text, 'Roussel')

    await give(admin.person.id, 'management')
    await runJobs()
    assert.lengthOf(mail.messages, 2)
    await give(remi.id, 'admin')
    await runJobs()
    assert.lengthOf(mail.messages, 3)
  })
})
