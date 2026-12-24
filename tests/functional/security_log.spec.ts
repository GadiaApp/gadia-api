import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import Delegation from '#models/delegation'
import SecurityEvent from '#models/security_event'
import Session from '#models/session'
import ActivationService from '#services/activation_service'
import DelegationService from '#services/delegation_service'
import SignInService from '#services/sign_in_service'
import { BROWSER, PASSWORD, createActive, createPending, outcome } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { breakLog, listEvents, listKinds } from '#tests/helpers/logs'
import { createReferenceSchool } from '#tests/helpers/school'
import { createStaff } from '#tests/helpers/signed_in'

const LOGIN = { login: 'paul.martin', password: PASSWORD }
const NEW_PASSWORD = 'another one 42'
const activation = new ActivationService()
const signIn = new SignInService()

test.group('Security log', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('tells the life of an account', async ({ client, assert }) => {
    const { account, code } = await createPending()
    const browser = new TestBrowser(client)
    await browser.send('POST', '/api/auth/activation', { ...LOGIN, code })
    await browser.send('POST', '/api/account/password', {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    })
    await browser.send('DELETE', '/api/account/sessions')
    await browser.send('POST', '/api/auth/logout')
    await browser.send('POST', '/api/auth/logout')
    await browser.send('POST', '/api/auth/login', { ...LOGIN, password: NEW_PASSWORD })
    const sessions = await browser.send('GET', '/api/account/sessions')
    await browser.send('DELETE', `/api/account/sessions/${sessions.body().data[0].id}`)

    const { personId } = account
    const own = { personId, actorId: personId }
    assert.deepEqual(await listEvents(), [
      { kind: 'code_issued', personId, actorId: null },
      { kind: 'activated', ...own },
      { kind: 'password_changed', ...own },
      { kind: 'sessions_closed', ...own },
      { kind: 'signed_out', ...own },
      { kind: 'signed_in', ...own },
      { kind: 'sessions_closed', ...own },
    ])
  })

  test('keeps the network and the browser, not the address', async ({ assert }) => {
    await createActive()
    await signIn.signIn({ ...LOGIN, ...BROWSER, userAgent: 'x'.repeat(300) })
    const event = await SecurityEvent.findByOrFail('kind', 'signed_in')
    assert.equal(event.address, '203.0.113.0')
    assert.lengthOf(event.userAgent!, 255)
    const issued = await SecurityEvent.findByOrFail('kind', 'code_issued')
    assert.isNull(issued.address)
    assert.isNull(issued.userAgent)
  })

  test('tells the failures, without what was typed', async ({ assert }) => {
    const { personId } = await createActive()
    await outcome(signIn.signIn({ ...LOGIN, ...BROWSER, password: 'typed-secret' }))
    await outcome(signIn.signIn({ ...LOGIN, ...BROWSER, login: 'typed-login' }))
    await outcome(activation.check(LOGIN.login, 'TYPE-DCOD-EXXX', BROWSER))
    await outcome(activation.check('typed-login', 'TYPE-DCOD-EXXX', BROWSER))
    const events = await listEvents()
    assert.deepEqual(events.slice(1), [
      { kind: 'sign_in_failed', personId, actorId: null },
      { kind: 'sign_in_failed', personId: null, actorId: null },
      { kind: 'code_refused', personId, actorId: null },
      { kind: 'code_refused', personId: null, actorId: null },
    ])
    const lines = JSON.stringify(await SecurityEvent.all())
    assert.notMatch(lines, /type/i)
  })

  test('writes a single line for a wait', async ({ assert }) => {
    await createActive()
    for (let i = 0; i < 10; i++) {
      await outcome(signIn.signIn({ ...LOGIN, ...BROWSER, password: 'wrong' }))
    }
    const kinds = await listKinds()
    assert.lengthOf(
      kinds.filter((kind) => kind === 'sign_in_failed'),
      5
    )
    assert.lengthOf(
      kinds.filter((kind) => kind === 'sign_in_blocked'),
      1
    )
  })

  test('does not tell a wait when the fifth attempt succeeds', async ({ assert }) => {
    await createActive()
    for (let i = 0; i < 4; i++) {
      await outcome(signIn.signIn({ ...LOGIN, ...BROWSER, password: 'wrong' }))
    }
    assert.equal(await outcome(signIn.signIn({ ...LOGIN, ...BROWSER })), 'done')
    assert.notInclude(await listKinds(), 'sign_in_blocked')
  })

  test('tells a wrong current password', async ({ assert }) => {
    const { id, personId } = await createActive()
    const { session } = await signIn.signIn({ ...LOGIN, ...BROWSER })
    const change = signIn.changePassword({
      accountId: id,
      sessionId: session.id,
      currentPassword: 'wrong',
      newPassword: NEW_PASSWORD,
      source: BROWSER,
    })
    assert.equal(await outcome(change), 'E_WRONG_CREDENTIALS')
    const events = await listEvents()
    assert.deepEqual(events.at(-1), { kind: 'password_refused', personId, actorId: personId })
  })

  test('tells the loans, with the lender and the borrower', async ({ assert }) => {
    const { martin } = await createReferenceSchool()
    const manager = await createStaff('management')
    const service = new DelegationService()
    const { id } = await service.lend({
      lenderId: manager.id,
      borrowerId: martin.id,
      actions: ['pupil.record'],
      from: '2026-10-01',
      until: '2026-10-02',
      source: BROWSER,
    })
    await service.revoke(id, manager.id, BROWSER)
    const both = { personId: martin.id, actorId: manager.id }
    assert.deepEqual(await listEvents(), [
      { kind: 'right_lent', ...both },
      { kind: 'right_returned', ...both },
    ])
  })
})

test.group('Security log | broken', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('cancels the changes to an account', async ({ client, assert, cleanup }) => {
    const { account, code } = await createPending()
    const active = await createActive('Anne')
    const anne = { ...LOGIN, login: 'anne.martin' }
    const opened = await signIn.signIn({ ...anne, ...BROWSER })
    await signIn.signIn({ ...anne, ...BROWSER })
    await breakLog('security_events', cleanup)

    await assert.rejects(() => activation.activate({ ...LOGIN, ...BROWSER, code }))
    const pending = await Account.findOrFail(account.id)
    assert.equal(pending.status, 'pending')
    await assert.rejects(() => activation.issue([account.id]))
    await assert.rejects(() => signIn.signIn({ ...anne, ...BROWSER }))
    await assert.rejects(() =>
      signIn.changePassword({
        accountId: active.id,
        sessionId: opened.session.id,
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
        source: BROWSER,
      })
    )
    const browser = new TestBrowser(client)
    browser.cookies.set('gadia_session', opened.token)
    browser.cookies.set('__Host-gadia_session', opened.token)
    for (const [method, url] of [
      ['DELETE', '/api/account/sessions'],
      ['DELETE', `/api/account/sessions/${opened.session.id}`],
      ['POST', '/api/auth/logout'],
    ] as const) {
      const response = await browser.send(method, url)
      response.assertStatus(500)
    }
    const { passwordHash } = await Account.findOrFail(active.id)
    assert.equal(passwordHash, active.passwordHash)
    assert.lengthOf(await Session.all(), 2)
    const former = await activation.check('paul.martin', code, BROWSER)
    assert.equal(former.firstName, 'Paul')
  })

  test('cancels a loan and its end', async ({ assert, cleanup }) => {
    const { martin } = await createReferenceSchool()
    const manager = await createStaff('management')
    const service = new DelegationService()
    const lend = () =>
      service.lend({
        lenderId: manager.id,
        borrowerId: martin.id,
        actions: ['pupil.record'],
        from: '2026-10-01',
        until: '2026-10-02',
        source: null,
      })
    const { id } = await lend()
    await breakLog('security_events', cleanup)
    await assert.rejects(lend)
    await assert.rejects(() => service.revoke(id, manager.id, null))
    const loans = await Delegation.all()
    assert.lengthOf(loans, 1)
    assert.isNull(loans[0].revokedAt)
  })
})
