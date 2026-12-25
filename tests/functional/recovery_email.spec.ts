import { DateTime } from 'luxon'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import { PASSWORD } from '#tests/helpers/accounts'
import Session from '#models/session'
import { codeOfSheet, useSheet } from '#tests/helpers/sheets'
import type { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { listJobs, runJobs } from '#tests/helpers/jobs'
import { breakLog, listEvents } from '#tests/helpers/logs'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'
import { useMail } from '#tests/helpers/smtp_server'

const URL = '/api/account/recovery-email'
const ADDRESS = 'marc@famille.example'

async function setup(client: ApiClient, cleanup: TestContext['cleanup']) {
  const { marc, ...school } = await createFamilies()
  const mail = await useMail(cleanup)
  const browser = await signInAs(client, marc.id)
  const account = await Account.findByOrFail('personId', marc.id)
  return { ...school, marc, mail, browser, account }
}

async function outcome(response: Promise<{ body(): any }>) {
  const answer = await response
  return answer.body().error?.code ?? 'done'
}

const ask = (browser: TestBrowser, address = ADDRESS) =>
  outcome(browser.send('POST', URL, { address }))
const confirm = (browser: TestBrowser, code: string) =>
  outcome(browser.send('POST', `${URL}/confirm`, { code }))

async function read(browser: TestBrowser) {
  const response = await browser.send('GET', URL)
  return response.body().data
}

const codeIn = (text: string) => text.match(/\d{3} \d{3}/)![0]
const another = (code: string) => (code.startsWith('1') ? '200 000' : '100 000')

/**
 * Asks for an address and types the code that it receives
 */
async function choose(
  browser: TestBrowser,
  mail: Awaited<ReturnType<typeof useMail>>,
  address = ADDRESS
) {
  await ask(browser, address)
  await runJobs()
  return confirm(browser, codeIn(mail.messages.at(-1)!.text))
}

test.group('Recovery address', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('is kept once its code is typed', async ({ client, assert, cleanup }) => {
    const { browser, mail, marc } = await setup(client, cleanup)
    const none = { address: null, verifiedAt: null, usableFrom: null, pending: null }
    assert.deepEqual(await read(browser), none)

    assert.equal(await ask(browser), 'done')
    assert.deepEqual(await read(browser), { ...none, pending: ADDRESS })
    assert.isEmpty(await runJobs())
    assert.lengthOf(mail.messages, 1)
    const [{ to, text }] = mail.messages
    assert.deepEqual(to, [ADDRESS])
    assert.notInclude(text, 'marc.martin')

    assert.equal(await confirm(browser, codeIn(text)), 'done')
    const { address, verifiedAt, usableFrom, pending } = await read(browser)
    assert.deepEqual({ address, pending }, { address: ADDRESS, pending: null })
    const days = DateTime.fromISO(usableFrom).diff(DateTime.fromISO(verifiedAt), 'days').days
    assert.equal(days, 7)
    assert.deepInclude(await listEvents(), {
      kind: 'recovery_email_changed',
      personId: marc.id,
      actorId: marc.id,
    })
    assert.equal(await confirm(browser, codeIn(text)), 'E_WRONG_EMAIL_CODE')
  })

  test('keeps the former one until the new one is verified', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, mail, account } = await setup(client, cleanup)
    await choose(browser, mail)
    const verifiedAt = DateTime.now().minus({ days: 30 })
    await Account.query().where('id', account.id).update({ recoveryEmailVerifiedAt: verifiedAt })

    await ask(browser, 'marc@travail.example')
    const waiting = await read(browser)
    assert.equal(waiting.address, ADDRESS)
    assert.equal(waiting.pending, 'marc@travail.example')

    await runJobs()
    assert.equal(await confirm(browser, codeIn(mail.messages.at(-1)!.text)), 'done')
    const changed = await read(browser)
    assert.equal(changed.address, 'marc@travail.example')
    assert.isAbove(DateTime.fromISO(changed.usableFrom).toMillis(), DateTime.now().toMillis())
  })

  test('is forgotten with a new password during its first week', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, mail, account, marc } = await setup(client, cleanup)
    const change = (currentPassword: string, newPassword: string) =>
      outcome(browser.send('POST', '/api/account/password', { currentPassword, newPassword }))
    await choose(browser, mail)
    await ask(browser, 'eve@mal.example')
    await runJobs()
    const code = codeIn(mail.messages.at(-1)!.text)
    assert.equal(await change(PASSWORD, 'encore une autre phrase'), 'done')
    const { address, pending } = await read(browser)
    assert.deepEqual({ address, pending }, { address: null, pending: null })
    assert.equal(await confirm(browser, code), 'E_WRONG_EMAIL_CODE')
    const events = await listEvents()
    const removed = events.filter(({ kind }) => kind === 'recovery_email_changed')
    assert.lengthOf(removed, 2)
    assert.equal(removed[1].personId, marc.id)

    const recoveryEmailVerifiedAt = DateTime.now().minus({ days: 8 })
    const former = await Account.findOrFail(account.id)
    await former.merge({ recoveryEmail: ADDRESS, recoveryEmailVerifiedAt }).save()
    assert.equal(await change('encore une autre phrase', PASSWORD), 'done')
    const kept = await read(browser)
    assert.equal(kept.address, ADDRESS)
  })

  test('is not asked without end by confirming each time', async ({ client, assert, cleanup }) => {
    const { browser, mail } = await setup(client, cleanup)
    const answers: string[] = []
    for (let index = 0; index < 6; index++) {
      const target = `marc+${index}@famille.example`
      const answer = await ask(browser, target)
      answers.push(answer)
      if (answer !== 'done') break
      await runJobs()
      const received = mail.messages.find(
        ({ to, text }) => to[0] === target && /\d{3} \d{3}/.test(text)
      )
      assert.equal(await confirm(browser, codeIn(received!.text)), 'done')
    }
    assert.equal(answers.at(-1), 'E_TOO_MANY_ATTEMPTS')
  })

  test('does not wait again when it is verified twice', async ({ client, assert, cleanup }) => {
    const { browser, mail, account } = await setup(client, cleanup)
    await choose(browser, mail)
    const verifiedAt = DateTime.now().minus({ days: 30 })
    await Account.query().where('id', account.id).update({ recoveryEmailVerifiedAt: verifiedAt })
    const before = await read(browser)
    assert.equal(await choose(browser, mail, 'MARC@famille.example'), 'done')
    const after = await read(browser)
    assert.equal(after.verifiedAt, before.verifiedAt)
  })

  test('cannot be verified by guessing', async ({ client, assert, cleanup }) => {
    const { browser, mail } = await setup(client, cleanup)
    await ask(browser)
    assert.equal(await confirm(browser, '000 000'), 'E_WRONG_EMAIL_CODE')
    await runJobs()
    const code = codeIn(mail.messages[0].text)
    for (let index = 0; index < 5; index++) {
      assert.equal(await confirm(browser, another(code)), 'E_WRONG_EMAIL_CODE')
    }
    assert.equal(await confirm(browser, code), 'E_WRONG_EMAIL_CODE')
    const { address } = await read(browser)
    assert.isNull(address)
  })

  test('refuses many guesses sent at once', async ({ client, assert, cleanup }) => {
    const { browser, mail } = await setup(client, cleanup)
    await ask(browser)
    await runJobs()
    const code = codeIn(mail.messages[0].text)
    await Promise.all(Array.from({ length: 5 }, () => confirm(browser, another(code))))
    assert.equal(await confirm(browser, code), 'E_WRONG_EMAIL_CODE')
  })

  test('refuses an old code, and the code of someone else', async ({ client, assert, cleanup }) => {
    const { browser, mail, remi } = await setup(client, cleanup)
    const other = await signInAs(client, remi.id)
    await ask(browser)
    await ask(other, 'remi@famille.example')
    await runJobs()
    const codeOf = (address: string) =>
      codeIn(mail.messages.find(({ to }) => to[0] === address)!.text)
    assert.equal(await confirm(other, codeOf(ADDRESS)), 'E_WRONG_EMAIL_CODE')

    const past = DateTime.now().minus({ seconds: 1 }).toJSDate()
    await db.from('email_checks').update({ expires_at: past })
    assert.equal(await confirm(browser, codeOf(ADDRESS)), 'E_WRONG_EMAIL_CODE')
    const { pending } = await read(browser)
    assert.isNull(pending)
  })

  test('only sends the code of the last request', async ({ client, assert, cleanup }) => {
    const { browser, mail } = await setup(client, cleanup)
    await ask(browser, 'erreur@famille.example')
    await ask(browser)
    await runJobs()
    assert.deepEqual(
      mail.messages.map(({ to }) => to),
      [[ADDRESS]]
    )
  })

  test('can be shared by two people', async ({ client, assert, cleanup }) => {
    const { browser, mail, remi } = await setup(client, cleanup)
    const other = await signInAs(client, remi.id)
    assert.equal(await choose(browser, mail), 'done')
    assert.equal(await choose(other, mail), 'done')
  })

  test('does not flood an address', async ({ client, assert, cleanup }) => {
    const { browser, remi } = await setup(client, cleanup)
    const other = await signInAs(client, remi.id)
    const answers: string[] = []
    for (let index = 0; index < 3; index++) {
      answers.push(await ask(browser), await ask(other))
    }
    assert.equal(answers.at(-1), 'E_TOO_MANY_ATTEMPTS')
    assert.lengthOf(
      answers.filter((answer) => answer === 'done'),
      5
    )
  })

  test('is not written in the queue with its code', async ({ client, assert, cleanup }) => {
    const { browser } = await setup(client, cleanup)
    await ask(browser)
    const [job] = await listJobs()
    assert.notInclude(job.text, 'famille.example')
    assert.notMatch(JSON.stringify(job.payload), /code/)
    await runJobs()
    const [check] = await db.from('email_checks')
    assert.match(check.code_hash, /^[0-9a-f]{64}$/)
  })

  test('needs a mail server, a real address and a recent proof', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, mail } = await setup(client, cleanup)
    for (const address of ['marc', 'marc@famille.example, eve@mal.example', 'a@b\r\nBcc: c@d.fr']) {
      assert.equal(await ask(browser, address), 'VALIDATION_ERROR')
    }
    await choose(browser, mail)
    await Session.query().update({ provedAt: DateTime.now().minus({ minutes: 11 }) })
    assert.equal(await ask(browser), 'E_PROOF_REQUIRED')
    assert.equal(await outcome(browser.send('DELETE', URL)), 'E_PROOF_REQUIRED')
  })

  test('is not offered without a mail server', async ({ client, assert }) => {
    const { marc } = await createFamilies()
    const browser = await signInAs(client, marc.id)
    assert.equal(await ask(browser), 'E_MAIL_UNSET')
    assert.isEmpty(await listJobs())
  })

  test('can be removed', async ({ client, assert, cleanup }) => {
    const { browser, mail } = await setup(client, cleanup)
    await choose(browser, mail)
    await ask(browser, 'marc@travail.example')
    assert.equal(await outcome(browser.send('DELETE', URL)), 'done')
    const { address, pending } = await read(browser)
    assert.deepEqual({ address, pending }, { address: null, pending: null })
    assert.isEmpty(await runJobs())
    const receivers = mail.messages.flatMap(({ to }) => to)
    assert.notInclude(receivers, 'marc@travail.example')
  })

  test('changes nothing when the log cannot be written', async ({ client, assert, cleanup }) => {
    const { browser, mail } = await setup(client, cleanup)
    await ask(browser)
    await runJobs()
    await breakLog('security_events', cleanup)
    await confirm(browser, codeIn(mail.messages[0].text))
    const { address } = await read(browser)
    assert.isNull(address)
  })

  test('is forgotten when a sheet is used: a thief may have added it', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, mail, account } = await setup(client, cleanup)
    await choose(browser, mail)
    await ask(browser, 'eve@mal.example')
    const { browser: cpe } = await signInStaff(client, 'school_life')
    const owner = await useSheet(client, await codeOfSheet(cpe, account))
    const { address, pending } = await read(owner)
    assert.deepEqual({ address, pending }, { address: null, pending: null })
  })

  test('is forgotten when the person starts to work at the school', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, mail, account, marc } = await setup(client, cleanup)
    await choose(browser, mail)
    const { browser: admin } = await signInStaff(client, 'admin')
    const role = { personId: marc.id, role: 'school_life', from: '2026-10-01' }
    assert.equal(await outcome(admin.send('POST', '/api/staff', role)), 'done')
    await account.refresh()
    assert.isNull(account.recoveryEmail)
    assert.isNull(account.recoveryEmailVerifiedAt)
  })

  test('stays when someone who already works there gets another role', async ({
    client,
    assert,
    cleanup,
  }) => {
    await setup(client, cleanup)
    const { browser: admin } = await signInStaff(client, 'admin')
    const { person } = await signInStaff(client, 'school_life')
    const account = await Account.findByOrFail('personId', person.id)
    const chosen = { recoveryEmail: ADDRESS, recoveryEmailVerifiedAt: DateTime.now() }
    await account.merge(chosen).save()
    const role = { personId: person.id, role: 'management', from: '2026-10-01' }
    await admin.send('POST', '/api/staff', role)
    await account.refresh()
    assert.equal(account.recoveryEmail, ADDRESS)
  })
})
