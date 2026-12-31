import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import type Person from '#models/person'
import Session from '#models/session'
import ActivationService from '#services/activation_service'
import { PASSWORD } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { openJourney } from '#tests/helpers/provider_journey'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { createReferenceSchool } from '#tests/helpers/school'
import { onSchoolDay } from '#tests/helpers/school_day'
import { protect } from '#tests/helpers/second_step'
import { signInAs } from '#tests/helpers/signed_in'
import { linkAccount, openSpace } from '#tests/helpers/spaces'

const DAYS = 24 * 60 * 60

/**
 * Two pupils and a teacher who come from the same provider, in one browser
 */
async function setup(client: ApiClient, cleanup: TestContext['cleanup']) {
  const journey = await openJourney(client, cleanup)
  const { paul, lea, martin } = await createReferenceSchool()
  for (const role of ['pupil', 'teacher', 'guardian'] as const) {
    await openSpace(role, true, [journey.id])
  }
  const link = async ({ id }: Person, subject: string) => {
    await signInAs(client, id)
    const account = await Account.findByOrFail('personId', id)
    await linkAccount(account.id, journey.id, subject)
    return account
  }
  const accounts = {
    paul: await link(paul, 'paul'),
    lea: await link(lea, 'lea'),
    martin: await link(martin, 'martin'),
  }
  const { browser } = journey
  const come = async (subject: keyof typeof accounts, from = browser) => {
    await from.send('POST', '/api/auth/logout')
    await journey.signIn(from, '/', subject)
    const cookie = from.setCookies.find((line) => line.startsWith('gadia_session='))!
    const { asksDevice } = await dataOf(from, 'GET', '/api/auth/session')
    const lasts = Number(/Max-Age=(\d+)/.exec(cookie)?.[1] ?? 0) / DAYS
    return { asksDevice, lasts }
  }
  const answer = async (isPersonal: boolean, from = browser) =>
    codeOf(from, 'POST', '/api/auth/device', { isPersonal })
  return { ...journey, accounts, come, answer }
}

test.group('Personal devices', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('keep the session as long as the role allows', async ({ client, assert, cleanup }) => {
    const { browser, come, answer } = await setup(client, cleanup)
    assert.deepEqual(await come('paul'), { asksDevice: true, lasts: 0 })
    assert.isNull(await answer(true))
    const now = browser.setCookies.find((line) => line.startsWith('gadia_session='))!
    assert.match(now, new RegExp(`Max-Age=${180 * DAYS}`))
    const { asksDevice } = await dataOf(browser, 'GET', '/api/auth/session')
    assert.isFalse(asksDevice)
    assert.deepEqual(await come('paul'), { asksDevice: false, lasts: 180 })

    const other = new TestBrowser(client)
    await come('martin', other)
    await answer(true, other)
    assert.deepEqual(await come('martin', other), { asksDevice: false, lasts: 30 })
  })

  test('tell the page whether the session is short', async ({ client, assert, cleanup }) => {
    const { browser, come, answer, accounts } = await setup(client, cleanup)
    const isShort = async () => {
      const { isShared } = await dataOf(browser, 'GET', '/api/auth/session')
      return isShared
    }
    await come('paul')
    assert.isTrue(await isShort(), 'before any answer')
    await answer(false)
    await come('paul')
    assert.isTrue(await isShort(), 'answered another day')
    await answer(true)
    assert.isFalse(await isShort(), 'personal')
    const { login } = accounts.paul
    const credentials = { login, password: PASSWORD, isShared: true }
    const opened = await dataOf(browser, 'POST', '/api/auth/login', credentials)
    assert.isTrue(opened.isShared, 'with a password')
  })

  test('let a page close a forgotten session without touching the next one', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, come } = await setup(client, cleanup)
    await come('paul')
    const { openedAt } = await dataOf(browser, 'GET', '/api/auth/session')
    await new Promise((resolve) => setTimeout(resolve, 5))
    await come('lea')
    const kept = await dataOf(browser, 'POST', '/api/auth/logout', { openedAt })
    assert.isNull(kept.provider)
    const session = await dataOf(browser, 'GET', '/api/auth/session')
    assert.notEqual(session.openedAt, openedAt)
    const now = { openedAt: session.openedAt }
    const closed = await dataOf(browser, 'POST', '/api/auth/logout', now)
    assert.equal(closed.provider.name, 'Mon ENT')
    assert.equal(await codeOf(browser, 'GET', '/api/auth/session'), 'E_SIGNED_OUT')
  })

  test('are asked about once, for each person', async ({ client, assert, cleanup }) => {
    const { come, answer } = await setup(client, cleanup)
    await come('paul')
    await answer(false)
    assert.deepEqual(await come('paul'), { asksDevice: false, lasts: 0 })
    assert.deepEqual(await come('lea'), { asksDevice: true, lasts: 0 })
    await answer(true)
    assert.deepEqual(await come('paul'), { asksDevice: false, lasts: 0 })
  })

  test('are only named just after coming from a provider', async ({ client, assert, cleanup }) => {
    const { browser, come, answer, accounts } = await setup(client, cleanup)
    await come('paul')
    const createdAt = DateTime.now().minus({ minutes: 11 }).toJSDate()
    await Session.query().update({ createdAt })
    assert.equal(await answer(true), 'E_DEVICE_TOO_LATE')
    const { asksDevice } = await dataOf(browser, 'GET', '/api/auth/session')
    assert.isFalse(asksDevice)

    const direct = new TestBrowser(client)
    const { login } = accounts.paul
    await dataOf(direct, 'POST', '/api/auth/login', { login, password: PASSWORD, isShared: true })
    assert.equal(await answer(true, direct), 'E_DEVICE_TOO_LATE')
  })

  test('do not replace the second step', async ({ client, assert, cleanup }) => {
    const { browser, signIn, answer, accounts } = await setup(client, cleanup)
    const { code } = await protect(accounts.martin)
    const enter = (gap: number) =>
      dataOf(browser, 'POST', '/api/auth/mfa/code', { code: code(gap) })
    assert.equal(await signIn(browser, '/', 'martin'), '/verification')
    const { asksDevice } = await enter(0)
    assert.isTrue(asksDevice)
    assert.isNull(await answer(true))
    await browser.send('POST', '/api/auth/logout')
    assert.equal(await signIn(browser, '/', 'martin'), '/verification')
    await enter(1)
    const cookie = browser.setCookies.find((line) => line.startsWith('gadia_session='))!
    assert.match(cookie, new RegExp(`Max-Age=${30 * DAYS}`))
  })

  test('are forgotten with a new password', async ({ client, assert, cleanup }) => {
    const { come, answer, accounts } = await setup(client, cleanup)
    await come('paul')
    await answer(true)
    const [{ login, code }] = await new ActivationService().issue([accounts.paul.id])
    await dataOf(new TestBrowser(client), 'POST', '/api/auth/activation', {
      ...{ login, code, password: 'encore une autre phrase' },
    })
    assert.deepEqual(await come('paul'), { asksDevice: true, lasts: 0 })
  })
})
