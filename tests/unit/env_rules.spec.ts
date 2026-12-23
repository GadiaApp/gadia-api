import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { test } from '@japa/runner'
import {
  atLeastOne,
  base64Certificates,
  base64Key,
  base64Pem,
  timeZone,
  trustedProxies,
} from '#validators/env_rules'
import { createCertificate } from '#tests/helpers/tls_database'

const encode = (value: string) => Buffer.from(value).toString('base64')

const pair = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})
const privatePem = encode(pair.privateKey)
const publicPem = encode(pair.publicKey)
const truncatedPem = encode(pair.privateKey.slice(0, 400))

test.group('Environment rules | base64Key', () => {
  test('returns a key of the expected length unchanged', ({ assert }) => {
    const key = randomBytes(32).toString('base64')
    assert.equal(base64Key(32)('MFA_KEY_BASE64', key), key)
  })

  test('refuses {$self}')
    .with(['a short key', 'a missing key', 'an empty key', 'text that is not base64'])
    .run(({ assert }, label) => {
      const value = {
        'a short key': randomBytes(16).toString('base64'),
        'a missing key': undefined,
        'an empty key': '',
        'text that is not base64': `${randomBytes(32).toString('base64')} !!`,
      }[label]
      assert.throws(() => base64Key(32)('MFA_KEY_BASE64', value), /MFA_KEY_BASE64/)
    })
})

test.group('Environment rules | base64Pem', () => {
  test('returns valid keys unchanged', ({ assert }) => {
    assert.equal(base64Pem('PRIVATE KEY')('JWT_PRIVATE_KEY_BASE64', privatePem), privatePem)
    assert.equal(base64Pem('PUBLIC KEY')('JWT_PUBLIC_KEY_BASE64', publicPem), publicPem)
  })

  test('refuses a missing or truncated key', ({ assert }) => {
    const rule = base64Pem('PRIVATE KEY')
    assert.throws(() => rule('JWT_PRIVATE_KEY_BASE64', undefined), /JWT_PRIVATE_KEY_BASE64/)
    assert.throws(() => rule('JWT_PRIVATE_KEY_BASE64', truncatedPem), /JWT_PRIVATE_KEY_BASE64/)
  })

  test('refuses a private key given as the public key', ({ assert }) => {
    assert.throws(
      () => base64Pem('PUBLIC KEY')('JWT_PUBLIC_KEY_BASE64', privatePem),
      /JWT_PUBLIC_KEY_BASE64/
    )
  })

  test('never reveals the value in the error', ({ assert }) => {
    let message = ''
    try {
      base64Pem('PUBLIC KEY')('JWT_PUBLIC_KEY_BASE64', privatePem)
    } catch (error) {
      message = (error as Error).message
    }
    assert.include(message, 'JWT_PUBLIC_KEY_BASE64')
    assert.notInclude(message, privatePem.slice(0, 40))
  })
})

test.group('Environment rules | base64Certificates', () => {
  const { ca, cert } = createCertificate('DNS:localhost')
  const rule = (value?: string, enabled = true) =>
    base64Certificates(() => enabled)('DB_SSL_CA_BASE64', value)

  test('accepts nothing, one certificate or several', ({ assert }) => {
    assert.isUndefined(rule(undefined))
    assert.isUndefined(rule(''))
    assert.equal(rule(encode(ca)), encode(ca))
    assert.equal(rule(encode(ca + cert)), encode(ca + cert))
  })

  test('refuses {$self}')
    .with(['a key', 'a second certificate that is cut', 'a file path'])
    .run(({ assert }, label) => {
      const value = {
        'a key': privatePem,
        'a second certificate that is cut': encode(ca + cert.slice(0, 200)),
        'a file path': '/certs/ca.pem',
      }[label]
      assert.throws(() => rule(value), /DB_SSL_CA_BASE64/)
    })

  test('refuses an authority that would not be used', ({ assert }) => {
    assert.throws(() => rule(encode(ca), false), /DB_SSL=on/)
  })
})

test.group('Environment rules | atLeastOne', () => {
  test('accepts a missing value and whole numbers from 1', ({ assert }) => {
    assert.isUndefined(atLeastOne('GDPR_RETENTION_DAYS', undefined))
    assert.isUndefined(atLeastOne('GDPR_RETENTION_DAYS', ''))
    assert.equal(atLeastOne('GDPR_RETENTION_DAYS', '180'), 180)
  })

  test('refuses {$self}')
    .with(['0', '-5', '1.5', 'never'])
    .run(({ assert }, value) => {
      assert.throws(() => atLeastOne('GDPR_RETENTION_DAYS', value), /GDPR_RETENTION_DAYS/)
    })
})

test.group('Environment rules | timeZone', () => {
  test('accepts a known zone and falls back to UTC', ({ assert }) => {
    assert.equal(timeZone('TZ', 'Europe/Paris'), 'Europe/Paris')
    assert.equal(timeZone('TZ', ''), 'UTC')
    assert.equal(timeZone('TZ', undefined), 'UTC')
  })

  test('refuses an unknown zone', ({ assert }) => {
    assert.throws(() => timeZone('TZ', 'Foo'), /"TZ".*Europe\/Paris/)
  })
})

test.group('Environment rules | trustedProxies', () => {
  test('accepts names, addresses and ranges', ({ assert }) => {
    const rule = (value?: string) => trustedProxies('TRUSTED_PROXIES', value)
    assert.deepEqual(rule(undefined), ['loopback'])
    assert.deepEqual(rule(''), ['loopback'])
    assert.deepEqual(rule('loopback, uniquelocal,192.0.2.1,10.0.0.0/8,2001:db8::/32'), [
      'loopback',
      'uniquelocal',
      '192.0.2.1',
      '10.0.0.0/8',
      '2001:db8::/32',
    ])
  })

  test('refuses {$self}')
    .with([
      '*',
      'caddy',
      '10.0.0.0/40',
      '10.0.0.0/',
      '10.0.0.0/8/8',
      '0.0.0.0/0',
      '::1.2.3.4',
      '::ffff:0:0/96',
    ])
    .run(({ assert }, value) => {
      assert.throws(() => trustedProxies('TRUSTED_PROXIES', value), /TRUSTED_PROXIES/)
    })
})
