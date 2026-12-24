import { test } from '@japa/runner'
import { authenticator } from 'otplib'
import MfaService from '#services/mfa_service'

test.group('MfaService', () => {
  test('encrypts a secret and verifies codes with it', ({ assert }) => {
    const secret = MfaService.generateSecret()
    const stored = MfaService.encryptSecret('account-1', secret)

    assert.notInclude(stored, secret)
    const decrypted = MfaService.decryptSecret('account-1', stored)
    assert.isTrue(MfaService.verify(authenticator.generate(secret), decrypted))
  })

  test('cannot use a secret copied to another account', ({ assert }) => {
    const stored = MfaService.encryptSecret('account-1', MfaService.generateSecret())
    assert.throws(() => MfaService.decryptSecret('account-2', stored))
  })
})
