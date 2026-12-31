import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import { SERVER } from '#contracts/logs'
import Account from '#models/account'
import StaffRole from '#models/staff_role'
import AccountManager from '#services/account_manager'
import ActivationService from '#services/activation_service'
import { keepAnAdmin } from '#services/last_admin'
import { hashToken } from '#services/secret'
import {
  BROWSER,
  PASSWORD,
  countComparisons,
  createActive,
  createPending,
  outcome,
} from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { runJobs } from '#tests/helpers/jobs'
import { codeOf } from '#tests/helpers/requests'
import { createReferenceSchool } from '#tests/helpers/school'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createStaff, signInAs } from '#tests/helpers/signed_in'
import { useMail } from '#tests/helpers/smtp_server'
import { createProvider, linkAccount, openSpace, signInFrom } from '#tests/helpers/spaces'

const DAY = '2026-10-01'
const NEW_PASSWORD = 'encore une autre phrase'

/**
 * An account that is only opened by a provider
 */
async function createLinked() {
  const { account } = await createPending()
  const { id: providerId } = await createProvider()
  await db.transaction(async (trx) => {
    await linkAccount(account.id, providerId)
    await account.useTransaction(trx).merge({ status: 'active' }).save()
  })
  return { account, providerId }
}

/**
 * Paul, a pupil who has a password and came from a provider, that his space is then left to
 */
async function leaveToProvider(client: ApiClient) {
  const { paul } = await createReferenceSchool()
  const { id } = await createProvider()
  const browser = await signInFrom(client, paul.id, id)
  const account = await Account.findByOrFail('personId', paul.id)
  await account
    .merge({
      recoveryEmail: 'paul@example.org',
      recoveryEmailVerifiedAt: DateTime.now().minus({ days: 8 }),
    })
    .save()
  const close = () => openSpace('pupil', false, [id])
  return { browser, account, close }
}

test.group('Account without a password', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('needs a link to be active', async ({ assert }) => {
    const { account } = await createPending()
    const activate = () => Account.query().where('id', account.id).update({ status: 'active' })
    assert.equal(await outcome(activate()), '23514')
    const { id } = await createProvider()
    const link = await linkAccount(account.id, id)
    assert.equal(await outcome(activate()), 'done')
    assert.equal(await outcome(link.delete()), '23514')
  })

  test('comes back active when it is enabled again', async ({ assert }) => {
    const { account } = await createLinked()
    const { account: unlinked } = await createPending('Anne')
    for (const { personId } of [account, unlinked]) {
      await db.transaction(async (trx) => {
        const manager = new AccountManager(SERVER, trx)
        await manager.disable(personId, DAY)
        await manager.enable(personId)
      })
    }
    await Promise.all([account.refresh(), unlinked.refresh()])
    assert.deepEqual([account.status, unlinked.status], ['active', 'pending'])
  })

  test('answers any password like an unknown login', async ({ client, assert, cleanup }) => {
    const { account } = await createLinked()
    const counter = countComparisons(cleanup)
    const browser = new TestBrowser(client)
    const credentials = { login: account.login, password: '' }
    for (const password of [PASSWORD, 'x']) {
      const body = { ...credentials, password }
      assert.equal(await codeOf(browser, 'POST', '/api/auth/login', body), 'E_WRONG_CREDENTIALS')
    }
    assert.equal(counter.total, 2)
  })

  test('cannot get one in a space left to a provider: {$self}')
    .with(['activation check', 'activation', 'change', 'reset link', 'recovery address'] as const)
    .run(async ({ client, assert }, way) => {
      const { browser, account, close } = await leaveToProvider(client)
      const [{ code }] = await new ActivationService().issue([account.id])
      const { login, passwordHash } = account
      await db.table('password_resets').insert({
        token_hash: hashToken('token'),
        account_id: account.id,
        expires_at: DateTime.now().plus({ hours: 1 }).toJSDate(),
        created_at: DateTime.now().toJSDate(),
      })
      const requests = {
        'activation check': ['/api/auth/activation/check', { login, code }],
        'activation': ['/api/auth/activation', { login, code, password: NEW_PASSWORD }],
        'change': [
          '/api/account/password',
          { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
        ],
        'reset link': ['/api/auth/password/reset', { token: 'token', password: NEW_PASSWORD }],
        'recovery address': ['/api/account/recovery-email', { address: 'new@example.org' }],
      } as const
      const [url, body] = requests[way]
      await close()
      assert.equal(await codeOf(browser, 'POST', url, body), 'E_PASSWORD_NOT_ALLOWED')
      await account.refresh()
      assert.equal(account.passwordHash, passwordHash)
      assert.lengthOf(await db.from('activation_codes'), 1)
    })

  test('gets no link by mail, and nothing says it', async ({ client, assert, cleanup }) => {
    const mail = await useMail(cleanup)
    const { browser, account, close } = await leaveToProvider(client)
    const ask = async () => {
      const body = { login: account.login }
      assert.isNull(await codeOf(browser, 'POST', '/api/auth/password/forgotten', body))
      await runJobs()
      return mail.messages.length
    }
    assert.equal(await ask(), 1)
    await close()
    assert.equal(await ask(), 1)
  })

  test('is not given by a mailbox', async ({ client, assert, cleanup }) => {
    const mail = await useMail(cleanup)
    const { account } = await createLinked()
    const recoveryEmailVerifiedAt = DateTime.now().minus({ days: 8 })
    await account.merge({ recoveryEmail: 'paul@example.org', recoveryEmailVerifiedAt }).save()
    const { login } = account
    await new TestBrowser(client).send('POST', '/api/auth/password/forgotten', { login })
    await runJobs()
    assert.isEmpty(mail.messages)
  })

  test('can get one when any of its spaces allows it', async ({ assert }) => {
    const { martin } = await createReferenceSchool()
    const { id } = await createProvider()
    await openSpace('teacher', false, [id])
    const account = await createActive()
    await Account.query().where('id', account.id).update({ personId: martin.id })
    const [{ login, code }] = await new ActivationService().issue([account.id])
    const activate = () =>
      new ActivationService().activate({ login, code, password: NEW_PASSWORD, ...BROWSER })
    await openSpace('guardian', false, [id])
    assert.equal(await outcome(activate()), 'E_PASSWORD_NOT_ALLOWED')
    await openSpace('guardian', true)
    assert.equal(await outcome(activate()), 'done')
  })

  test('does not count as the last administrator', async ({ client, assert }) => {
    const admin = await createStaff('admin')
    await signInAs(client, admin.id)
    const { account } = await createLinked()
    await StaffRole.create({ personId: account.personId, role: 'admin', startsOn: '2020-01-01' })
    const leave = () =>
      db.transaction((trx) =>
        keepAnAdmin(DAY, trx, () => trx.from('staff_roles').where('person_id', admin.id).delete())
      )
    assert.equal(await outcome(leave()), 'E_LAST_ADMIN')
  })
})
