import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { test } from '@japa/runner'
import {
  atLeastOne,
  base64Certificates,
  base64Key,
  logRetention,
  publicUrl,
  timeZone,
  trustedProxies,
} from '#validators/env_rules'
import { createCertificate } from '#tests/helpers/tls_database'

const encode = (value: string) => Buffer.from(value).toString('base64')

const privatePem = encode(
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8',
    format: 'pem',
  }) as string
)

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
    assert.isUndefined(atLeastOne('RATE_GLOBAL_POINTS', undefined))
    assert.isUndefined(atLeastOne('RATE_GLOBAL_POINTS', ''))
    assert.equal(atLeastOne('RATE_GLOBAL_POINTS', '180'), 180)
  })

  test('refuses {$self}')
    .with(['0', '-5', '1.5', 'never'])
    .run(({ assert }, value) => {
      assert.throws(() => atLeastOne('RATE_GLOBAL_POINTS', value), /RATE_GLOBAL_POINTS/)
    })
})

test.group('Environment rules | logRetention', () => {
  test('accepts a missing value and from 6 to 12 months', ({ assert }) => {
    assert.isUndefined(logRetention('LOG_RETENTION_DAYS', undefined))
    assert.isUndefined(logRetention('LOG_RETENTION_DAYS', ''))
    for (const days of [183, 365, 366]) {
      assert.equal(logRetention('LOG_RETENTION_DAYS', String(days)), days)
    }
  })

  test('refuses {$self}')
    .with(['0', '182', '367', '200.5', 'never'])
    .run(({ assert }, value) => {
      assert.throws(() => logRetention('LOG_RETENTION_DAYS', value), /LOG_RETENTION_DAYS/)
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

test.group('Environment rules | publicUrl', () => {
  test('returns the origin of {url}')
    .with([
      { url: 'https://gadia.example.org', origin: 'https://gadia.example.org' },
      { url: 'https://gadia.example.org/', origin: 'https://gadia.example.org' },
      { url: 'http://localhost:3333', origin: 'http://localhost:3333' },
    ])
    .run(({ assert }, { url, origin }) => {
      assert.equal(publicUrl('APP_URL', url), origin)
    })

  test('refuses {$self}')
    .with([
      '',
      'gadia.example.org',
      'ftp://gadia.example.org',
      'javascript:alert(1)',
      'https://alice:pass@gadia.example.org',
      'https://gadia.example.org/school',
      'https://gadia.example.org?x=1',
      'https://gadia.example.org#x',
    ])
    .run(({ assert }, url) => {
      assert.throws(() => publicUrl('APP_URL', url), /^"APP_URL" must be/)
      assert.throws(() => publicUrl('APP_URL'), /^"APP_URL" must be/)
    })

  test('never reveals the value in the error', ({ assert }) => {
    const refused = 'https://alice:pass@gadia.example.org'
    let message = ''
    try {
      publicUrl('APP_URL', refused)
    } catch (error) {
      message = (error as Error).message
    }
    assert.include(message, 'APP_URL')
    assert.notMatch(message, /alice|pass@/)
  })
})
