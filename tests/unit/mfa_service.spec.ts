import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { authenticator } from 'otplib'
import MfaService from '#services/mfa_service'
import User from '#models/user'

test.group('MfaService', (group) => {
  group.each.setup(() => testUtils.db().withGlobalTransaction())

  test('stores an encrypted secret and verifies codes with it', async ({ assert }) => {
    const user = await User.create({ email: 'mfa@example.test' })
    const secret = await MfaService.generateSecret(user)
    await user.refresh()

    assert.notInclude(user.mfaSecret!, secret)
    assert.isTrue(MfaService.verifyForUser(user, authenticator.generate(secret)))
  })

  test('cannot use a secret copied from another account', async ({ assert }) => {
    const owner = await User.create({ email: 'owner@example.test' })
    const secret = await MfaService.generateSecret(owner)
    const other = await User.create({ email: 'other@example.test', mfaSecret: owner.mfaSecret })

    assert.throws(() => MfaService.verifyForUser(other, authenticator.generate(secret)))
  })
})
