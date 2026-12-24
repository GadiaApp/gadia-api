import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import MfaService from '#services/mfa_service'
import { codeAt } from '#services/totp'
import { createActive, outcome } from '#tests/helpers/accounts'

const NOW = DateTime.fromISO('2026-12-24T10:00:12Z')
const STEP = Math.floor(NOW.toSeconds() / 30)

async function createProtected() {
  const account = await createActive()
  const service = new MfaService()
  const { secret } = await service.start(account)
  const backupCodes = await service.finish(account.id, codeAt(secret, STEP - 1), NOW)
  const use = (typed: string) => service.use(account.id, typed, NOW)
  return { account, service, secret, backupCodes, use }
}

test.group('MfaService', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('encrypts a secret for a single account', ({ assert }) => {
    const stored = MfaService.encryptSecret('account-1', 'SECRET')
    assert.notInclude(stored, 'SECRET')
    assert.equal(MfaService.decryptSecret('account-1', stored), 'SECRET')
    assert.throws(() => MfaService.decryptSecret('account-2', stored))
  })

  test('only counts once the first code is given', async ({ assert }) => {
    const account = await createActive()
    const service = new MfaService()
    const { secret, uri } = await service.start(account)
    assert.include(uri, `secret=${secret}`)
    assert.match(uri, /^otpauth:\/\/totp\/Gadia:paul\.martin%40/)
    assert.isFalse(await service.isProtected(account.id))
    assert.isNull(await service.use(account.id, codeAt(secret, STEP), NOW))

    const wrong = codeAt(secret, STEP + 9)
    assert.equal(await outcome(service.finish(account.id, wrong, NOW)), 'E_WRONG_SECOND_STEP')
    const codes = await service.finish(account.id, codeAt(secret, STEP), NOW)
    assert.lengthOf(new Set(codes), 10)
    for (const code of codes) assert.match(code, /^[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/)
    assert.isTrue(await service.isProtected(account.id))
    assert.equal(await outcome(service.start(account)), 'E_MFA_EXISTS')
  })

  test('starting again cancels the former secret', async ({ assert }) => {
    const account = await createActive()
    const service = new MfaService()
    const first = await service.start(account)
    const second = await service.start(account)
    const former = codeAt(first.secret, STEP)
    assert.equal(await outcome(service.finish(account.id, former, NOW)), 'E_WRONG_SECOND_STEP')
    await service.finish(account.id, codeAt(second.secret, STEP), NOW)
  })

  test('accepts a code once, and none before it', async ({ assert }) => {
    const { secret, use } = await createProtected()
    assert.isNull(await use(codeAt(secret, STEP - 1)))
    const code = codeAt(secret, STEP + 1)
    assert.equal(await use(`${code.slice(0, 3)} ${code.slice(3)}`), 'totp')
    assert.isNull(await use(code))
    assert.isNull(await use(codeAt(secret, STEP)))
  })

  test('accepts one of several identical codes sent together', async ({ assert }) => {
    const { secret, use, backupCodes } = await createProtected()
    for (const code of [codeAt(secret, STEP), backupCodes[0]]) {
      const answers = await Promise.all(Array.from({ length: 5 }, () => use(code)))
      assert.lengthOf(answers.filter(Boolean), 1)
    }
  })

  test('accepts each backup code once, however it is typed', async ({ assert }) => {
    const { account, service, use, backupCodes } = await createProtected()
    assert.equal(await use(backupCodes[3].toLowerCase().replace('-', ' ')), 'backup')
    assert.isNull(await use(backupCodes[3]))
    assert.equal(await service.countBackupCodes(account.id), 9)

    const renewed = await service.renewBackupCodes(account.id)
    assert.isNull(await use(backupCodes[4]))
    assert.equal(await use(renewed[0]), 'backup')
  })

  test('keeps nothing readable, and nothing once removed', async ({ assert }) => {
    const { account, service, secret, backupCodes, use } = await createProtected()
    const read = async () => {
      const rows = [...(await db.from('mfa_methods')), ...(await db.from('backup_codes'))]
      return rows.map((row) => JSON.stringify(row))
    }
    const lines = await read()
    const stored = lines.join()
    for (const value of [secret, ...backupCodes, ...backupCodes.map((c) => c.replace('-', ''))]) {
      assert.notInclude(stored, value)
    }
    assert.isTrue(await service.remove(account.id))
    assert.isFalse(await service.remove(account.id))
    assert.isEmpty(await read())
    assert.isNull(await use(codeAt(secret, STEP + 1)))
  })

  test('is not used by another account', async ({ assert }) => {
    const { secret, backupCodes } = await createProtected()
    const other = await createActive('Anne')
    const service = new MfaService()
    assert.isNull(await service.use(other.id, codeAt(secret, STEP), NOW))
    assert.isNull(await service.use(other.id, backupCodes[0], NOW))
  })
})
