import { DateTime } from 'luxon'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import ace from '@adonisjs/core/services/ace'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import KnownDevices from '#services/known_devices'
import MfaMethod from '#models/mfa_method'
import Session from '#models/session'
import { codeAt } from '#services/totp'
import { PASSWORD } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { breakLog, listEvents, listKinds } from '#tests/helpers/logs'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createStaff, signInAs } from '#tests/helpers/signed_in'
import { currentStep, protectPerson } from '#tests/helpers/second_step'

const URL = '/api/account/mfa'

async function read(browser: TestBrowser) {
  const response = await browser.send('GET', URL)
  return response.body().data
}

async function codeOf(response: Promise<{ status(): number; body(): any }>) {
  const answer = await response
  const { error, data } = answer.body()
  return error ? error.code : (data ?? 'done')
}

/**
 * Makes every session forget when the person last proved who they are
 */
const forgetProofs = () =>
  Session.query().update({ provedAt: DateTime.now().minus({ minutes: 11 }).toJSDate() })

async function setUp(browser: TestBrowser) {
  const started = await browser.send('POST', URL)
  const { secret, uri } = started.body().data
  const code = codeAt(secret, currentStep() - 1)
  const finished = await browser.send('POST', `${URL}/confirm`, { code })
  return { secret, uri, backupCodes: finished.body().data?.backupCodes as string[] }
}

async function signInAgain(client: ApiClient, personId: string) {
  const { login } = await Account.findByOrFail('personId', personId)
  const browser = new TestBrowser(client)
  const response = await browser.send('POST', '/api/auth/login', { login, password: PASSWORD })
  return { browser, step: response.body().data.step }
}

test.group('Settings of the second step', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('protect the account of a teacher who wants it', async ({ client, assert }) => {
    const { martin } = await createFamilies()
    const browser = await signInAs(client, martin.id)
    const before = { isEnabled: false, isRequired: false, isOffered: true, backupCodes: 0 }
    assert.deepEqual(await read(browser), before)
    const other = await signInAgain(client, martin.id)

    const { uri, secret, backupCodes } = await setUp(browser)
    assert.include(uri, secret)
    assert.lengthOf(backupCodes, 10)
    assert.deepEqual(await read(browser), { ...before, isEnabled: true, backupCodes: 10 })
    const closed = await other.browser.send('GET', '/api/auth/session')
    closed.assertStatus(401)
    const again = await signInAgain(client, martin.id)
    assert.equal(again.step, 'code')
    assert.include(await listKinds(), 'mfa_added')
  })

  test('trust no browser that only had the password, except this one', async ({
    client,
    assert,
  }) => {
    const { martin } = await createFamilies()
    const browser = await signInAs(client, martin.id)
    const thief = await signInAgain(client, martin.id)
    const { login } = await Account.findByOrFail('personId', martin.id)
    const isKnown = (one: TestBrowser) =>
      new KnownDevices().isKnown(login, one.cookies.get('gadia_device')!)
    assert.isTrue(await isKnown(thief.browser))
    await setUp(browser)
    assert.isFalse(await isKnown(thief.browser))
    assert.isTrue(await isKnown(browser))

    const other = await signInAgain(client, martin.id)
    assert.equal(other.step, 'code')
    await browser.send('DELETE', URL)
    const closed = await other.browser.send('GET', '/api/auth/session')
    closed.assertStatus(401)
  })

  test('are what a member of the management meets first', async ({ client, assert }) => {
    const person = await createStaff('management')
    await signInAs(client, person.id)
    await MfaMethod.query().delete()
    const { browser, step } = await signInAgain(client, person.id)
    assert.equal(step, 'setup')
    assert.containsSubset(await read(browser), { isEnabled: false, isRequired: true })
    await setUp(browser)
    const session = await browser.send('GET', '/api/auth/session')
    assert.equal(session.body().data.step, 'done')
    assert.equal(await codeOf(browser.send('DELETE', URL)), 'E_MFA_COMPULSORY')
  })

  test('stay closed to whoever only has the password', async ({ client, assert }) => {
    const { martin } = await createFamilies()
    await signInAs(client, martin.id)
    await protectPerson(martin.id)
    const { browser } = await signInAgain(client, martin.id)
    const requests = [
      browser.send('GET', URL),
      browser.send('POST', URL),
      browser.send('POST', `${URL}/confirm`, { code: '000000' }),
      browser.send('POST', '/api/auth/proof', { password: PASSWORD }),
    ]
    for (const request of requests) assert.equal(await codeOf(request), 'E_MFA_REQUIRED')
  })

  test('are not offered to a pupil', async ({ client, assert }) => {
    const { lea } = await createFamilies()
    const browser = await signInAs(client, lea.id)
    assert.containsSubset(await read(browser), { isOffered: false, isRequired: false })
    assert.equal(await codeOf(browser.send('POST', URL)), 'E_MFA_NOT_OFFERED')
  })

  test('refuse a wrong first code', async ({ client, assert }) => {
    const { martin } = await createFamilies()
    const browser = await signInAs(client, martin.id)
    await browser.send('POST', URL)
    const wrong = browser.send('POST', `${URL}/confirm`, { code: '000000' })
    assert.equal(await codeOf(wrong), 'E_WRONG_SECOND_STEP')
    assert.containsSubset(await read(browser), { isEnabled: false })
  })

  test('renew the backup codes, and remove the second step', async ({ client, assert }) => {
    const { martin } = await createFamilies()
    const browser = await signInAs(client, martin.id)
    assert.equal(await codeOf(browser.send('POST', `${URL}/backup-codes`)), 'E_MFA_MISSING')
    const { backupCodes } = await setUp(browser)
    const renewed = await browser.send('POST', `${URL}/backup-codes`)
    assert.lengthOf(renewed.body().data.backupCodes, 10)
    assert.notInclude(renewed.body().data.backupCodes, backupCodes[0])

    const removed = await browser.send('DELETE', URL)
    removed.assertStatus(200)
    assert.containsSubset(await read(browser), { isEnabled: false, backupCodes: 0 })
    const again = await signInAgain(client, martin.id)
    assert.equal(again.step, 'done')
    assert.includeMembers(await listKinds(), ['backup_codes_renewed', 'mfa_removed'])
  })

  test('change nothing without a line in the log', async ({ client, assert, cleanup }) => {
    const { martin } = await createFamilies()
    const browser = await signInAs(client, martin.id)
    await browser.send('POST', URL)
    const { id } = await Account.findByOrFail('personId', martin.id)
    const { secret } = await MfaMethod.findByOrFail('accountId', id)
    assert.isString(secret)
    await breakLog('security_events', cleanup)
    const { backupCodes } = await setUp(browser)
    assert.isUndefined(backupCodes)
    assert.containsSubset(await read(browser), { isEnabled: false, backupCodes: 0 })
  })
})

test.group('Removal of the second step of someone else', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('follows the limits of the accounts', async ({ client, assert }) => {
    const { martin, marc } = await createFamilies()
    const schoolLife = await signInStaff(client, 'school_life')
    const admin = await signInStaff(client, 'admin')
    const browsers = [await signInAs(client, marc.id), await signInAs(client, martin.id)]
    for (const { id } of [marc, martin]) await protectPerson(id)
    const remove = (from: TestBrowser, id: string) =>
      codeOf(from.send('DELETE', `/api/people/${id}/account/mfa`))

    assert.equal(await remove(browsers[0], martin.id), 'E_RIGHT_MISSING')
    assert.equal(await remove(schoolLife.browser, martin.id), 'E_STAFF_ACCOUNT')
    assert.equal(await remove(admin.browser, admin.person.id), 'E_OWN_FAMILY')
    assert.equal(await remove(schoolLife.browser, marc.id), 'done')
    assert.equal(await remove(admin.browser, martin.id), 'done')
    for (const browser of browsers) {
      const session = await browser.send('GET', '/api/auth/session')
      session.assertStatus(401)
    }
    const line = { kind: 'mfa_removed' as const, personId: marc.id }
    assert.deepInclude(await listEvents(), { ...line, actorId: schoolLife.person.id })

    const { browser } = await signInAgain(client, marc.id)
    const events = await browser.send('GET', '/api/account/events')
    assert.include(JSON.stringify(events.body().data), 'mfa_removed')
  })

  test('can be done from the server for the only administrator', async ({ client, assert }) => {
    const { person } = await signInStaff(client, 'admin')
    const { login } = await Account.findByOrFail('personId', person.id)
    const command = await ace.exec('account:mfa:remove', [login])
    command.assertSucceeded()
    const { step } = await signInAgain(client, person.id)
    assert.equal(step, 'setup')
    assert.deepInclude(await listEvents(), {
      kind: 'mfa_removed',
      personId: person.id,
      actorId: null,
    })
    const unknown = await ace.exec('account:mfa:remove', ['nobody'])
    unknown.assertFailed()
  })
})

test.group('Recent proof', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('is asked again after ten minutes', async ({ client, assert }) => {
    const { martin } = await createFamilies()
    const browser = await signInAs(client, martin.id)
    await forgetProofs()
    const refused = await browser.send('POST', URL)
    refused.assertStatus(403)
    assert.containsSubset(refused.body().error, { code: 'E_PROOF_REQUIRED', needs: 'password' })
    const reading = await browser.send('GET', URL)
    reading.assertStatus(200)

    const wrong = browser.send('POST', '/api/auth/proof', { password: 'something else' })
    assert.equal(await codeOf(wrong), 'E_WRONG_CREDENTIALS')
    assert.equal(await codeOf(browser.send('POST', URL)), 'E_PROOF_REQUIRED')
    const proved = await browser.send('POST', '/api/auth/proof', { password: PASSWORD })
    proved.assertStatus(200)
    const started = await browser.send('POST', URL)
    started.assertStatus(200)
  })

  test('is a code for those who have one', async ({ client, assert }) => {
    const { person, browser } = await signInStaff(client, 'admin')
    await MfaMethod.query().delete()
    const { code } = await protectPerson(person.id)
    await forgetProofs()
    const refused = await browser.send('POST', '/api/staff', {})
    assert.containsSubset(refused.body().error, { code: 'E_PROOF_REQUIRED', needs: 'code' })
    const prove = (body: object) => codeOf(browser.send('POST', '/api/auth/proof', body))
    assert.equal(await prove({ password: PASSWORD }), 'E_WRONG_SECOND_STEP')
    assert.equal(await prove({ code: '000000' }), 'E_WRONG_SECOND_STEP')
    assert.equal(await prove({ code: code() }), 'done')
    assert.equal(await codeOf(browser.send('POST', '/api/staff', {})), 'VALIDATION_ERROR')
  })

  test('cannot be guessed', async ({ client, assert }) => {
    const { martin } = await createFamilies()
    const browser = await signInAs(client, martin.id)
    const guess = () => codeOf(browser.send('POST', '/api/auth/proof', { password: 'guess' }))
    const answers: string[] = []
    for (let index = 0; index < 6; index++) answers.push(await guess())
    assert.equal(answers.at(-2), 'E_WRONG_CREDENTIALS')
    assert.equal(answers.at(-1), 'E_TOO_MANY_ATTEMPTS')
    assert.include(await listKinds(), 'password_refused')
  })

  test('does not block the sign-in when it is guessed', async ({ client, assert }) => {
    const { person, browser } = await signInStaff(client, 'admin')
    await MfaMethod.query().delete()
    const { code } = await protectPerson(person.id)
    const prove = () => codeOf(browser.send('POST', '/api/auth/proof', { code: '000000' }))
    for (let index = 0; index < 5; index++) await prove()
    assert.equal(await prove(), 'E_TOO_MANY_ATTEMPTS')
    const { login } = await Account.findByOrFail('personId', person.id)
    await browser.send('POST', '/api/auth/login', { login, password: PASSWORD })
    const entered = await browser.send('POST', '/api/auth/mfa/code', { code: code() })
    entered.assertStatus(200)
  })

  test('only counts for the session where it is given', async ({ client, assert }) => {
    const { martin } = await createFamilies()
    const first = await signInAs(client, martin.id)
    const second = await signInAgain(client, martin.id)
    await forgetProofs()
    await first.send('POST', '/api/auth/proof', { password: PASSWORD })
    assert.equal(await codeOf(second.browser.send('POST', URL)), 'E_PROOF_REQUIRED')
  })

  test('is not asked to someone without the right', async ({ client, assert }) => {
    const { martin } = await createFamilies()
    const browser = await signInAs(client, martin.id)
    await forgetProofs()
    assert.equal(await codeOf(browser.send('POST', '/api/staff', {})), 'E_RIGHT_MISSING')
  })
  test('is asked before a hidden address is shown again', async ({ client, assert }) => {
    const { remi } = await createFamilies()
    const { browser } = await signInStaff(client, 'management')
    const change = (body: object) => codeOf(browser.send('PATCH', `/api/people/${remi.id}`, body))
    await forgetProofs()
    assert.equal(await change({ isContactConfidential: true, phone: '06' }), 'done')
    assert.equal(await change({ isContactConfidential: true, phone: '07' }), 'done')
    assert.equal(await change({ isContactConfidential: false }), 'E_PROOF_REQUIRED')
    await remi.refresh()
    assert.isTrue(remi.isContactConfidential)
    await browser.send('POST', '/api/auth/proof', { password: PASSWORD })
    await Session.query().update({ provedAt: DateTime.now().toJSDate() })
    assert.equal(await change({ isContactConfidential: false }), 'done')
    await forgetProofs()
    assert.equal(await change({ isContactConfidential: false, phone: '08' }), 'done')
  })
})
