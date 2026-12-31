import { randomUUID } from 'node:crypto'
import { DateTime, type DurationLikeObject } from 'luxon'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import SignInPurgeService from '#services/sign_in_purge_service'
import { createActive, createPending } from '#tests/helpers/accounts'
import { createProvider } from '#tests/helpers/spaces'

const NOW = DateTime.fromISO('2026-12-24T04:00:00Z')
const ago = (duration: DurationLikeObject) => NOW.minus(duration).toJSDate()

test.group('Purge of the sign-in data', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('removes what can no longer be used, and nothing else', async ({ assert }) => {
    const { id } = await createActive('Paul')
    const { account: anne } = await createPending('Anne')
    const session = { account_id: id, is_shared: false }
    await db.table('sessions').multiInsert(
      [
        { token_hash: 'kept', last_seen_at: ago({ days: 29 }), created_at: ago({ days: 179 }) },
        { token_hash: 'idle', last_seen_at: ago({ days: 31 }), created_at: ago({ days: 40 }) },
        { token_hash: 'old', last_seen_at: ago({ days: 1 }), created_at: ago({ days: 181 }) },
      ].map((row, index) => ({
        ...session,
        ...row,
        id: `${index}0000000-0000-4000-8000-000000000000`,
      }))
    )
    await db
      .from('activation_codes')
      .where('account_id', id)
      .update({ expires_at: ago({ days: 61 }) })
    await db
      .from('activation_codes')
      .where('account_id', anne.id)
      .update({ expires_at: ago({ days: 59 }) })
    await db.table('known_devices').multiInsert([
      { account_id: id, device_hash: 'kept', last_used_at: ago({ days: 179 }) },
      { account_id: id, device_hash: 'old', last_used_at: ago({ days: 181 }) },
    ])
    await db.table('login_attempts').multiInsert([
      { key: 'kept', count: 25, started_at: ago({ hours: 23 }) },
      { key: 'old', count: 25, started_at: ago({ hours: 25 }) },
    ])

    const unfinished = { kind: 'totp', secret: 'x', created_at: ago({ days: 2 }) }
    await db.table('mfa_methods').multiInsert([
      { ...unfinished, id: randomUUID(), account_id: id, updated_at: ago({ hours: 25 }) },
      { ...unfinished, id: randomUUID(), account_id: anne.id, updated_at: ago({ hours: 23 }) },
    ])

    const dates = (minutes: number) => ({
      expires_at: ago({ minutes }),
      created_at: ago({ days: 1 }),
    })
    await db.table('email_checks').multiInsert([
      { id: randomUUID(), account_id: id, address: 'a@b.example', ...dates(1) },
      { id: randomUUID(), account_id: anne.id, address: 'a@b.example', ...dates(-1) },
    ])
    await db.table('password_resets').multiInsert([
      { token_hash: 'old', account_id: id, ...dates(1) },
      { token_hash: 'kept', account_id: id, ...dates(-1) },
    ])

    const { id: providerId } = await createProvider()
    const request = { provider_id: providerId, browser_hash: 'browser', return_to: '/' }
    await db.table('sign_in_requests').multiInsert([
      { state_hash: 'old', ...request, expires_at: ago({ minutes: 1 }) },
      { state_hash: 'kept', ...request, expires_at: ago({ minutes: -1 }) },
    ])
    await db.table('logout_receipts').multiInsert([
      { provider_id: providerId, notice_hash: 'old', expires_at: ago({ minutes: 1 }) },
      { provider_id: providerId, notice_hash: 'kept', expires_at: ago({ minutes: -1 }) },
    ])

    const removed = await new SignInPurgeService().run(NOW)
    assert.deepEqual(removed, { sessions: 2, codes: 1, devices: 1, attempts: 1 })
    const left = async (table: string, column: string) => {
      const rows = await db.from(table).select(column)
      return rows.map((row) => row[column])
    }
    assert.deepEqual(await left('sessions', 'token_hash'), ['kept'])
    assert.deepEqual(await left('activation_codes', 'account_id'), [anne.id])
    assert.deepEqual(await left('known_devices', 'device_hash'), ['kept'])
    assert.deepEqual(await left('login_attempts', 'key'), ['kept'])
    assert.deepEqual(await left('mfa_methods', 'account_id'), [anne.id])
    assert.deepEqual(await left('email_checks', 'account_id'), [anne.id])
    assert.deepEqual(await left('password_resets', 'token_hash'), ['kept'])
    assert.deepEqual(await left('sign_in_requests', 'state_hash'), ['kept'])
    assert.deepEqual(await left('logout_receipts', 'notice_hash'), ['kept'])
    assert.lengthOf(await Account.all(), 2)
  })
})
