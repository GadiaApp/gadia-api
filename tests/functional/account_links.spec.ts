import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'
import type Person from '#models/person'
import Session from '#models/session'
import StaffRole from '#models/staff_role'
import AccountService from '#services/account_service'
import ActivationService from '#services/activation_service'
import MfaService from '#services/mfa_service'
import { PASSWORD, createActive, createPending } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { signInStaff } from '#tests/helpers/family'
import { runJobs } from '#tests/helpers/jobs'
import { listKinds } from '#tests/helpers/logs'
import { openJourney } from '#tests/helpers/provider_journey'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { createReferenceSchool } from '#tests/helpers/school'
import { onSchoolDay } from '#tests/helpers/school_day'
import { protect } from '#tests/helpers/second_step'
import { signInAs } from '#tests/helpers/signed_in'
import { useMail } from '#tests/helpers/smtp_server'
import { linkAccount, openSpace } from '#tests/helpers/spaces'

const PATH = '/api/auth/link'

/**
 * Prints the sheet of a person who has no account yet
 */
async function printFor({ id }: Person) {
  const [account] = await new AccountService().create([id])
  const [{ login, code }] = await new ActivationService().issue([account.id])
  return { account, login, code }
}

async function setup(client: ApiClient, cleanup: TestContext['cleanup']) {
  const journey = await openJourney(client, cleanup)
  const school = await createReferenceSchool()
  await openSpace('pupil', true, [journey.id])
  return { ...journey, ...school }
}

const countLinks = async () => {
  const links = await ExternalIdentity.all()
  return links.length
}

test.group('Linking an account', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('opens it with the printed code, without any password', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, signIn, paul } = await setup(client, cleanup)
    const { account, login, code } = await printFor(paul)
    await signIn(browser, '/appel')
    const session = await dataOf(browser, 'POST', PATH, { login, code })
    assert.containsSubset(session, { step: 'done', login, roles: ['pupil'] })
    await account.refresh()
    assert.deepEqual([account.status, account.passwordHash], ['active', null])
    const row = await Session.firstOrFail()
    assert.isNotNull(row.externalIdentityId)
    assert.isNotNull(row.provedAt)
    assert.isEmpty(await db.from('activation_codes'))
    assert.isFalse(browser.cookies.has('gadia_link'))
    assert.includeMembers(await listKinds(), ['provider_linked', 'signed_in'])

    const later = new TestBrowser(client)
    assert.equal(await signIn(later, '/appel'), '/appel')
  })

  test('works with a password, and leaves the other ways in', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, signIn, paul, id } = await setup(client, cleanup)
    const former = await signInAs(client, paul.id)
    const { id: accountId, login } = await Account.findByOrFail('personId', paul.id)
    await linkAccount(accountId, id, 'first')
    await signIn()
    assert.isNull(await codeOf(browser, 'POST', PATH, { login, password: PASSWORD }))
    assert.equal(await countLinks(), 2)
    assert.isNull(await codeOf(former, 'GET', '/api/auth/session'))
    await signIn(browser, '/', 'first')
    assert.isNull(await codeOf(former, 'POST', '/api/auth/login', { login, password: PASSWORD }))
  })

  test('ends the former ways in with a printed code: {$self}')
    .with(['new session', 'kept session'] as const)
    .run(async ({ client, assert, cleanup }, kind) => {
      const mail = await useMail(cleanup)
      const { browser, signIn, paul } = await setup(client, cleanup)
      const former = await signInAs(client, paul.id)
      const used = kind === 'kept session' ? await signInAs(client, paul.id) : browser
      const account = await Account.findByOrFail('personId', paul.id)
      const { id: accountId, login } = account
      const recoveryEmailVerifiedAt = DateTime.now().minus({ days: 8 })
      await account.merge({ recoveryEmail: 'paul@example.org', recoveryEmailVerifiedAt }).save()
      const [{ code }] = await new ActivationService().issue([accountId])
      await signIn(used)
      const session = await dataOf(used, 'POST', PATH, { login, code })
      assert.equal(session.step, 'done')

      await account.refresh()
      assert.deepEqual([account.status, account.recoveryEmail], ['active', null])
      assert.equal(await codeOf(former, 'GET', '/api/auth/session'), 'E_SIGNED_OUT')
      assert.isNull(await codeOf(used, 'GET', '/api/auth/session'))
      const credentials = { login, password: PASSWORD }
      const refused = await codeOf(former, 'POST', '/api/auth/login', credentials)
      assert.equal(refused, 'E_WRONG_CREDENTIALS')
      await runJobs()
      const subjects = mail.messages.map(({ subject }) => subject)
      assert.include(subjects, 'Votre compte a été relié')
    })

  test('never takes the password of the last administrator', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, signIn, id } = await setup(client, cleanup)
    const account = await createActive()
    const { personId, login } = account
    await StaffRole.create({ personId, role: 'admin', startsOn: '2020-01-01' })
    await openSpace('admin', true, [id])
    const { code: secondCode } = await protect(account)
    const [{ code }] = await new ActivationService().issue([account.id])
    await signIn()
    const proof = { login, code, secondCode: secondCode() }
    assert.equal(await codeOf(browser, 'POST', PATH, proof), 'E_LAST_ADMIN')
    assert.lengthOf(await db.from('activation_codes'), 1)
    assert.equal(await countLinks(), 0)
  })

  test('keeps a session that already opens as much', async ({ client, assert, cleanup }) => {
    const { signIn, paul } = await setup(client, cleanup)
    const browser = await signInAs(client, paul.id)
    const { login } = await Account.findByOrFail('personId', paul.id)
    const former = await Session.firstOrFail()
    for (const subject of ['paul', 'paul', 'second']) {
      await db.from('external_identities').where({ subject }).update({ subject: 'moved' })
      await signIn(browser, '/', subject)
      await db.from('external_identities').where({ subject: 'moved' }).update({ subject })
      const session = await dataOf(browser, 'POST', PATH, { login, password: PASSWORD })
      assert.equal(session.step, 'done')
    }
    assert.equal(await countLinks(), 2)
    const [kept, ...others] = await Session.all()
    assert.deepEqual([kept.id, kept.isShared, others.length], [former.id, false, 0])
    assert.isFalse(browser.cookies.has('gadia_link'))
  })

  test('sees a second step that is added meanwhile', async ({ client, assert, cleanup }) => {
    const { browser, signIn } = await setup(client, cleanup)
    const account = await createActive()
    await signIn()
    const { isProtected } = MfaService.prototype
    let reads = 0
    MfaService.prototype.isProtected = async function (...given) {
      reads++
      return reads > 1 && given[0] === account.id
    }
    cleanup(() => {
      MfaService.prototype.isProtected = isProtected
    })
    const proof = { login: account.login, password: PASSWORD }
    assert.equal(await codeOf(browser, 'POST', PATH, proof), 'E_SECOND_STEP_NEEDED')
    assert.equal(await countLinks(), 0)
  })

  test('refuses alike an unknown login, a wrong proof and a disabled account', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, signIn, paul } = await setup(client, cleanup)
    const { login, code } = await printFor(paul)
    const disabled = await createPending('Anne')
    await disabled.account.merge({ status: 'disabled' }).save()
    await createActive('Zoé')
    await signIn()
    for (const proof of [
      { login: 'nobody', code },
      { login, code: 'WRON-GWRO-NGWR' },
      { login: disabled.account.login, code: disabled.code },
      { login: 'nobody.else', password: PASSWORD },
      { login: 'zoe.martin', password: 'wrong' },
    ]) {
      const response = await browser.send('POST', PATH, proof)
      assert.equal(response.status(), 401)
      const { code: refusal, remaining } = response.body().error
      assert.deepEqual([refusal, remaining], ['E_WRONG_LINK_PROOF', 4])
    }
    assert.equal(await countLinks(), 0)
  })

  test('tells that a code is over only to who has it', async ({ client, assert, cleanup }) => {
    const { browser, signIn, paul } = await setup(client, cleanup)
    const { login, code } = await printFor(paul)
    const expiredAt = DateTime.now().minus({ days: 3 })
    await db.from('activation_codes').update({ expires_at: expiredAt.toJSDate() })
    await signIn()
    const right = await browser.send('POST', PATH, { login, code })
    assert.containsSubset(right.body().error, {
      code: 'E_CODE_EXPIRED',
      expiredAt: expiredAt.toUTC().toISO(),
    })
    for (const proof of [
      { login: 'nobody', code },
      { login, code: 'WRON-GWRO-NGWR' },
    ]) {
      assert.equal(await codeOf(browser, 'POST', PATH, proof), 'E_WRONG_LINK_PROOF')
    }
  })

  test('counts its failures with those of the sign-in', async ({ client, assert, cleanup }) => {
    const { browser, signIn } = await setup(client, cleanup)
    const { login } = await createActive()
    await signIn()
    const wrong = { login, password: 'wrong' }
    for (const remaining of [4, 3, 2]) {
      const failed = await browser.send('POST', '/api/auth/login', wrong)
      assert.equal(failed.status(), 401, `with ${remaining} left`)
    }
    const fourth = await browser.send('POST', PATH, wrong)
    assert.equal(fourth.body().error.remaining, 1)
    assert.equal(await codeOf(browser, 'POST', PATH, wrong), 'E_WRONG_LINK_PROOF')
    const right = { login, password: PASSWORD }
    assert.equal(await codeOf(browser, 'POST', PATH, right), 'E_TOO_MANY_ATTEMPTS')
  })

  test('never spends the code for nothing: {$self}')
    .with(['taken', 'closed', 'somebody else', 'second step'] as const)
    .run(async ({ client, assert, cleanup }, reason) => {
      const { browser, signIn, paul, id } = await setup(client, cleanup)
      const { account, login, code } = await printFor(paul)
      const other = await createActive('Alice')
      if (reason === 'somebody else') {
        await browser.send('POST', '/api/auth/login', { login: other.login, password: PASSWORD })
      }
      await signIn()
      if (reason === 'taken') await linkAccount(other.id, id, 'paul')
      if (reason === 'closed') await openSpace('pupil', true)
      if (reason === 'second step') await protect(account)
      const expected = {
        'taken': 'E_IDENTITY_TAKEN',
        'closed': 'E_SPACE_CLOSED',
        'somebody else': 'E_SOMEBODY_ELSE',
        'second step': 'E_SECOND_STEP_NEEDED',
      }[reason]
      assert.equal(await codeOf(browser, 'POST', PATH, { login, code }), expected)
      const codes = await db.from('activation_codes').where('account_id', account.id)
      assert.lengthOf(codes, 1)
      assert.isNull(await ExternalIdentity.findBy('accountId', account.id))
    })

  test('asks for the second step before it makes the link', async ({ client, assert, cleanup }) => {
    const { browser, signIn, id } = await setup(client, cleanup)
    const account = await createActive()
    await StaffRole.create({
      ...{ personId: account.personId, role: 'management', startsOn: '2020-01-01' },
    })
    await openSpace('management', true, [id])
    const { code } = await protect(account)
    await signIn()
    const proof = { login: account.login, password: PASSWORD }
    const wrong = { ...proof, secondCode: '000000' }
    assert.equal(await codeOf(browser, 'POST', PATH, wrong), 'E_WRONG_SECOND_STEP')
    assert.equal(await countLinks(), 0)
    const session = await dataOf(browser, 'POST', PATH, { ...proof, secondCode: code() })
    assert.deepEqual([session.step, session.roles], ['done', ['management']])
  })

  test('gives an identity to one account only', async ({ client, assert, cleanup }) => {
    const { signIn } = await setup(client, cleanup)
    const [one, other] = [await createActive('Alice'), await createActive('Zoé')]
    const browsers = [new TestBrowser(client), new TestBrowser(client)]
    for (const browser of browsers) await signIn(browser)
    const codes = await Promise.all(
      [one, other].map(({ login }, index) =>
        codeOf(browsers[index], 'POST', PATH, { login, password: PASSWORD })
      )
    )
    assert.sameMembers(codes, [null, 'E_IDENTITY_TAKEN'])
    assert.equal(await countLinks(), 1)
  })

  test('refuses the sheet of somebody who lost their right', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, signIn, paul } = await setup(client, cleanup)
    const manager = await signInStaff(client, 'management')
    const [{ login, code }] = await dataOf(manager.browser, 'POST', '/api/accounts/codes', {
      personIds: [paul.id],
    })
    await StaffRole.query().where('personId', manager.person.id).delete()
    await signIn()
    assert.equal(await codeOf(browser, 'POST', PATH, { login, code }), 'E_WRONG_LINK_PROOF')
  })

  test('waits while a page closes a forgotten session', async ({ client, assert, cleanup }) => {
    const { browser, signIn, paul } = await setup(client, cleanup)
    const { login, code } = await printFor(paul)
    await signIn()
    await browser.send('POST', '/api/auth/logout', { openedAt: '2026-12-01T08:00:00.000Z' })
    assert.isNull(await codeOf(browser, 'POST', PATH, { login, code }))
  })

  test('is only offered to those whose space it opens', async ({ client, assert, cleanup }) => {
    const { id, paul, martin } = await setup(client, cleanup)
    const offered = async (personId: string) => {
      const browser = await signInAs(client, personId)
      const { providers } = await dataOf(browser, 'GET', '/api/account/links')
      return providers
    }
    assert.deepEqual(await offered(paul.id), [{ id, name: 'Mon ENT' }])
    assert.isEmpty(await offered(martin.id))
    const manager = await signInStaff(client, 'management')
    const sheets = await dataOf(manager.browser, 'POST', '/api/accounts/codes', {
      personIds: [paul.id],
    })
    assert.deepEqual(sheets[0].ways, { isGadiaOpen: true, providers: ['Mon ENT'] })
  })

  test('lasts after a new sheet, given and used', async ({ client, assert, cleanup }) => {
    const { browser, signIn, paul } = await setup(client, cleanup)
    const { account, login, code } = await printFor(paul)
    await signIn()
    await dataOf(browser, 'POST', PATH, { login, code })
    const [next] = await new ActivationService().issue([account.id])
    const later = new TestBrowser(client)
    assert.equal(await signIn(later), '/')
    await dataOf(new TestBrowser(client), 'POST', '/api/auth/activation', {
      ...{ login, code: next.code, password: 'encore une autre phrase' },
    })
    assert.equal(await signIn(new TestBrowser(client)), '/')
  })

  test('warns the person', async ({ client, assert, cleanup }) => {
    const mail = await useMail(cleanup)
    const { browser, signIn } = await setup(client, cleanup)
    const account = await createActive()
    const recoveryEmailVerifiedAt = DateTime.now().minus({ days: 8 })
    await account.merge({ recoveryEmail: 'paul@example.org', recoveryEmailVerifiedAt }).save()
    const proof = { login: account.login, password: PASSWORD }
    await signIn()
    await dataOf(browser, 'POST', PATH, proof)
    await runJobs()
    assert.lengthOf(mail.messages, 1)
    const [{ subject, text }] = mail.messages
    assert.equal(subject, 'Votre compte a été relié')
    assert.include(text, account.login)
  })
})
