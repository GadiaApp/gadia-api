import { DateTime, type DurationLikeObject } from 'luxon'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import limiter from '@adonisjs/limiter/services/main'
import env from '#start/env'
import Account from '#models/account'
import Session from '#models/session'
import { createActive, PASSWORD } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { listJobs, runJobs } from '#tests/helpers/jobs'
import { breakLog, listEvents, listKinds } from '#tests/helpers/logs'
import { onSchoolDay } from '#tests/helpers/school_day'
import { currentStep, protect } from '#tests/helpers/second_step'
import { signInAs } from '#tests/helpers/signed_in'
import { useMail } from '#tests/helpers/smtp_server'
import { startWorker, waitFor } from '#tests/helpers/worker'
import { rateLimitKey } from '#services/client_address'
import { sendPasswordLink } from '#services/password_links'
import { codeAt } from '#services/totp'

const ADDRESS = 'marc@famille.example'
const NEW_PASSWORD = 'une phrase toute neuve'
const FORGOTTEN = '/api/auth/password/forgotten'

/**
 * Gives an account an address verified some time ago
 */
async function giveAddress(personId: string, ago: DurationLikeObject = { days: 8 }) {
  const account = await Account.findByOrFail('personId', personId)
  const recoveryEmailVerifiedAt = DateTime.now().minus(ago)
  return account.merge({ recoveryEmail: ADDRESS, recoveryEmailVerifiedAt }).save()
}

async function setup(client: ApiClient, ago?: DurationLikeObject) {
  const school = await createFamilies()
  const browser = await signInAs(client, school.marc.id)
  const account = await giveAddress(school.marc.id, ago)
  return { ...school, browser, account }
}

const forget = (client: ApiClient, login: string, headers = {}) =>
  new TestBrowser(client).send('POST', FORGOTTEN, { login }, headers)

const linkIn = (text: string) => text.match(/http\S+/)![0]
const tokenIn = (text: string) => new URL(linkIn(text)).hash.slice(1)

async function reset(browser: TestBrowser, token: string, password = NEW_PASSWORD) {
  const response = await browser.send('POST', '/api/auth/password/reset', { token, password })
  return response.body().error?.code ?? response.body().data.step
}

async function signIn(client: ApiClient, login: string, password: string) {
  const response = await new TestBrowser(client).send('POST', '/api/auth/login', {
    login,
    password,
  })
  return response.body().error?.code ?? response.body().data.step
}

async function isSignedIn(browser: TestBrowser) {
  const response = await browser.send('GET', '/api/auth/session')
  return response.status() === 200
}

/**
 * Asks for a link and reads it in the mail
 */
async function getToken(
  client: ApiClient,
  mail: Awaited<ReturnType<typeof useMail>>,
  login: string
) {
  await forget(client, login)
  await runJobs()
  return tokenIn(mail.messages.at(-1)!.text)
}

test.group('Forgotten password | link', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('gives a new password, once', async ({ client, assert, cleanup }) => {
    const { browser, account, marc } = await setup(client)
    const mail = await useMail(cleanup)
    const token = await getToken(client, mail, ' Marc.MARTIN ')
    const [{ to, text }] = mail.messages
    assert.deepEqual(to, [ADDRESS])
    assert.include(text, account.login)
    assert.equal(linkIn(text), `${env.get('APP_URL')}/nouveau-mot-de-passe#${token}`)
    assert.lengthOf(token, 43)

    const owner = new TestBrowser(client)
    assert.equal(await reset(owner, token), 'done')
    assert.isTrue(await isSignedIn(owner))
    assert.isFalse(await isSignedIn(browser))
    assert.equal(await signIn(client, account.login, PASSWORD), 'E_WRONG_CREDENTIALS')
    assert.equal(await signIn(client, account.login, NEW_PASSWORD), 'done')
    assert.equal(await reset(new TestBrowser(client), token), 'E_WRONG_LINK')

    const events = await listEvents()
    assert.deepInclude(events, { kind: 'password_link_sent', personId: marc.id, actorId: null })
    assert.deepInclude(events, { kind: 'password_reset', personId: marc.id, actorId: marc.id })
  })

  test('says whose account it is before the choice', async ({ client, assert, cleanup }) => {
    const { account } = await setup(client)
    const mail = await useMail(cleanup)
    const token = await getToken(client, mail, 'marc.martin')
    const check = async (value: string) => {
      const response = await new TestBrowser(client).send('POST', '/api/auth/password/check', {
        token: value,
      })
      return response.body().error?.code ?? response.body().data
    }
    assert.deepEqual(await check(token), { login: account.login })
    assert.equal(await check('x'), 'E_WRONG_LINK')
    assert.equal(await reset(new TestBrowser(client), token), 'done')
    assert.equal(await check(token), 'E_WRONG_LINK')
  })

  test('answers the same thing for every login', async ({ client, assert, cleanup }) => {
    const { remi, lea } = await setup(client)
    const mail = await useMail(cleanup)
    await signInAs(client, remi.id)
    await signInAs(client, lea.id)
    await giveAddress(lea.id)
    await Account.query().where('personId', lea.id).update({ status: 'disabled' })
    const { login: without } = await Account.findByOrFail('personId', remi.id)
    const { login: disabled } = await Account.findByOrFail('personId', lea.id)

    const answers = []
    for (const login of ['marc.martin', without, disabled, 'nobody']) {
      const response = await forget(client, login)
      const { requestId, ...body } = response.body()
      assert.isString(requestId)
      answers.push({ status: response.status(), body })
    }
    for (const answer of answers) assert.deepEqual(answer, answers[0])
    assert.equal(answers[0].status, 200)
    const jobs = await listJobs()
    assert.lengthOf(jobs, answers.length)
    assert.notInclude(jobs.map(({ text }) => text).join(), 'nobody')

    assert.isEmpty(await runJobs())
    assert.lengthOf(mail.messages, 1)
  })

  test('waits seven days after a new address', async ({ client, assert, cleanup }) => {
    const { marc } = await setup(client, { days: 6, hours: 23 })
    const mail = await useMail(cleanup)
    await forget(client, 'marc.martin')
    await runJobs()
    assert.isEmpty(mail.messages)

    await giveAddress(marc.id, { days: 7, minutes: 1 })
    await forget(client, 'marc.martin')
    await runJobs()
    assert.lengthOf(mail.messages, 1)
  })

  test('lasts one hour', async ({ client, assert, cleanup }) => {
    await setup(client)
    const mail = await useMail(cleanup)
    const token = await getToken(client, mail, 'marc.martin')
    const { expires_at: end } = await db.from('password_resets').first()
    const minutes = DateTime.fromJSDate(end).diff(DateTime.now(), 'minutes').minutes
    assert.closeTo(minutes, 60, 1)
    const past = DateTime.now().minus({ seconds: 1 }).toJSDate()
    await db.from('password_resets').update({ expires_at: past })
    assert.equal(await reset(new TestBrowser(client), token), 'E_WRONG_LINK')
  })

  test('passes once when it is used twice at the same time', async ({
    client,
    assert,
    cleanup,
  }) => {
    await setup(client)
    const mail = await useMail(cleanup)
    const token = await getToken(client, mail, 'marc.martin')
    const answers = await Promise.all(
      ['a', 'b'].map((end) => reset(new TestBrowser(client), token, `${NEW_PASSWORD} ${end}`))
    )
    assert.sameMembers(answers, ['done', 'E_WRONG_LINK'])
    assert.lengthOf(await Session.all(), 1)
  })

  test('still works after a weak password', async ({ client, assert, cleanup }) => {
    await setup(client)
    const mail = await useMail(cleanup)
    const token = await getToken(client, mail, 'marc.martin')
    const browser = new TestBrowser(client)
    assert.equal(await reset(browser, token, 'court'), 'E_WEAK_PASSWORD')
    assert.equal(await reset(browser, token, 'marc.martin 2026'), 'E_WEAK_PASSWORD')
    assert.equal(await reset(browser, token), 'done')
  })

  test('never replaces the second step', async ({ client, assert, cleanup }) => {
    const { account } = await setup(client)
    const { secret } = await protect(account)
    const mail = await useMail(cleanup)
    const token = await getToken(client, mail, 'marc.martin')
    const browser = new TestBrowser(client)
    assert.equal(await reset(browser, token), 'code')
    const family = await browser.send('GET', '/api/account/sessions')
    assert.equal(family.body().error.code, 'E_MFA_REQUIRED')
    const code = codeAt(secret, currentStep())
    const entered = await browser.send('POST', '/api/auth/mfa/code', { code })
    assert.equal(entered.body().data.step, 'done')
  })

  test('is cancelled by {reason}')
    .with([
      { reason: 'another password' },
      { reason: 'another link used' },
      { reason: 'the end of the address' },
      { reason: 'a disabled account' },
    ])
    .run(async ({ client, assert, cleanup }, { reason }) => {
      const { browser, marc } = await setup(client)
      const mail = await useMail(cleanup)
      const token = await getToken(client, mail, 'marc.martin')
      const { browser: cpe } = await signInStaff(client, 'school_life')
      const manage = (verb: string) =>
        cpe.send('POST', `/api/people/${marc.id}/account/${verb}`, {})
      const actions: Record<string, () => Promise<unknown>> = {
        'another password': () =>
          browser.send('POST', '/api/account/password', {
            currentPassword: PASSWORD,
            newPassword: 'encore une autre phrase',
          }),
        'another link used': async () => {
          const other = await getToken(client, mail, 'marc.martin')
          return reset(new TestBrowser(client), other)
        },
        'the end of the address': () => browser.send('DELETE', '/api/account/recovery-email'),
        'a disabled account': async () => {
          await manage('disable')
          return manage('enable')
        },
      }
      await actions[reason]()
      assert.equal(await reset(new TestBrowser(client), token, 'une phrase volée'), 'E_WRONG_LINK')
    })

  test('refuses an invented token', async ({ client, assert }) => {
    await setup(client)
    for (const token of ['x', 'é\u0000', 'A'.repeat(43)]) {
      assert.equal(await reset(new TestBrowser(client), token), 'E_WRONG_LINK')
    }
  })

  test('changes nothing when the log cannot be written', async ({ client, assert, cleanup }) => {
    const { browser, account } = await setup(client)
    const mail = await useMail(cleanup)
    const token = await getToken(client, mail, 'marc.martin')
    await breakLog('security_events', cleanup)
    await reset(new TestBrowser(client), token)
    assert.isTrue(await isSignedIn(browser))
    const { passwordHash } = await Account.findOrFail(account.id)
    assert.equal(passwordHash, account.passwordHash)
  })
})

test.group('Forgotten password | mail', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('is sent three times an hour at most', async ({ client, assert, cleanup }) => {
    await setup(client)
    const mail = await useMail(cleanup)
    for (let index = 0; index < 5; index++) await forget(client, 'marc.martin')
    await runJobs()
    assert.lengthOf(mail.messages, 3)
    const past = DateTime.now().minus({ minutes: 61 }).toJSDate()
    await db.from('password_resets').update({ created_at: past })
    await forget(client, 'marc.martin')
    await runJobs()
    assert.lengthOf(mail.messages, 4)
  })

  test('is sent ten times a day at most', async ({ client, assert, cleanup }) => {
    await setup(client)
    const mail = await useMail(cleanup)
    for (let index = 0; index < 12; index++) {
      await forget(client, 'marc.martin')
      await runJobs()
      await db.from('password_resets').delete()
    }
    assert.lengthOf(mail.messages, 10)
    const past = DateTime.now().minus({ hours: 25 }).toJSDate()
    await db.from('security_events').update({ created_at: past })
    await forget(client, 'marc.martin')
    await runJobs()
    assert.lengthOf(mail.messages, 11)
  })

  test('is limited when several workers send at once', async ({ client, assert, cleanup }) => {
    const { account } = await setup(client)
    const mail = await useMail(cleanup)
    const send = () => sendPasswordLink(account.id, DateTime.now())
    await Promise.all(Array.from({ length: 6 }, send))
    assert.lengthOf(mail.messages, 3)
  })

  test('is sent again after a failure, but not after an hour', async ({
    client,
    assert,
    cleanup,
  }) => {
    await setup(client)
    const mail = await useMail(cleanup, { refusal: '451 Later' })
    for (let index = 0; index < 4; index++) await forget(client, 'marc.martin')
    const [job] = await listJobs()
    assert.lengthOf(await runJobs(), 4)
    assert.isEmpty(await db.from('password_resets'))
    assert.isEmpty(await listKinds().then((kinds) => kinds.filter((kind) => /link/.test(kind))))
    mail.stop()

    const working = await useMail(cleanup)
    const row = { id: 'again', queue: 'default', status: 'pending' }
    await db.table('queue_jobs').insert({ ...row, data: job.text })
    assert.isEmpty(await runJobs())
    assert.lengthOf(working.messages, 1)

    const requestedAt = DateTime.now().minus({ minutes: 61 }).toISO()
    const old = { ...JSON.parse(job.text), payload: { ...job.payload, requestedAt } }
    await db.table('queue_jobs').insert({ ...row, data: JSON.stringify(old) })
    assert.isEmpty(await runJobs())
    assert.lengthOf(working.messages, 1)
  })

  test('ignores the host that the request announces', async ({ client, assert, cleanup }) => {
    await setup(client)
    const mail = await useMail(cleanup)
    await forget(client, 'marc.martin', {
      'X-Forwarded-Host': 'mal.example',
      'Host': 'mal.example',
    })
    await runJobs()
    assert.isTrue(linkIn(mail.messages[0].text).startsWith(`${env.get('APP_URL')}/`))
  })

  test('leaves neither the token nor the address in the queue', async ({
    client,
    assert,
    cleanup,
  }) => {
    await setup(client)
    const mail = await useMail(cleanup)
    await forget(client, 'marc.martin')
    const [job] = await listJobs()
    assert.sameMembers(Object.keys(job.payload), ['accountId', 'requestedAt'])
    await runJobs()
    const [{ token_hash: stored }] = await db.from('password_resets')
    assert.notEqual(stored, tokenIn(mail.messages[0].text))
  })

  test('is not asked without a mail server', async ({ client, assert }) => {
    await setup(client)
    const response = await forget(client, 'marc.martin')
    assert.equal(response.body().error.code, 'E_MAIL_UNSET')
    assert.isEmpty(await listJobs())
  })

  test('is still asked from a browser of the account when others ask too much', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, account } = await setup(client)
    await useMail(cleanup)
    const limits = limiter.use({ requests: 100, duration: '15 mins' })
    const address = '198.51.100.8'
    await limits.set(`password_link_${rateLimitKey(address)}`, 100, '15 mins')
    const stranger = new TestBrowser(client, address)
    const others = await stranger.send('POST', FORGOTTEN, { login: account.login })
    assert.equal(others.status(), 429)
    const known = new TestBrowser(client, address)
    for (const [name, value] of browser.cookies) known.cookies.set(name, value)
    const own = await known.send('POST', FORGOTTEN, { login: account.login })
    assert.equal(own.status(), 200)
  })

  test('is not asked without end from the same address', async ({ client, assert, cleanup }) => {
    await useMail(cleanup)
    const statuses: number[] = []
    const browser = new TestBrowser(client, '198.51.100.7')
    await db.from('rate_limits').delete()
    for (let index = 0; index < 101; index++) {
      const response = await browser.send('POST', FORGOTTEN, { login: `eleve${index}` })
      statuses.push(response.status())
      await db.from('rate_limits').where('key', 'like', '%ip_%').delete()
    }
    assert.lengthOf(
      statuses.filter((status) => status === 200),
      100
    )
    assert.equal(statuses.at(-1), 429)
  })
})

/**
 * The worker is another process: it does not follow the clock of the tests.
 */
test.group('Forgotten password | worker', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('is sent by the worker', async ({ client, assert, cleanup }) => {
    const { personId, login } = await createActive('Marc')
    await giveAddress(personId)
    const mail = await useMail(cleanup)
    const settings = {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(mail.port),
      SMTP_SECURITY: 'none',
      MAIL_FROM: 'gadia@lycee.example',
    }
    Object.assign(process.env, settings)
    cleanup(() => {
      for (const name of Object.keys(settings)) delete process.env[name]
    })
    await forget(client, login)
    startWorker(cleanup, 'worker')
    await waitFor(async () => mail.messages.length === 1)
    assert.equal(await reset(new TestBrowser(client), tokenIn(mail.messages[0].text)), 'done')
  }).timeout(20_000)
})
