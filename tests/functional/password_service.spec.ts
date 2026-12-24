import hash from '@adonisjs/core/services/hash'
import { Scrypt } from '@adonisjs/core/hash/drivers/scrypt'
import { test } from '@japa/runner'
import PasswordService from '#services/password_service'

const service = new PasswordService()
const HELENE = { login: 'helene.dupont2', firstName: 'Hélène', lastName: 'Dupont' }
const check = (password: string, person = HELENE) => service.check(password, person.login, person)

test.group('PasswordService | rules', () => {
  test('counts the characters that people see', ({ assert }) => {
    assert.equal(check('kj4 zqv8 wx'), 'too_short')
    assert.isNull(check('kj4 zqv8 wxm'))
    assert.equal(check('e\u0301'.repeat(11)), 'too_short')
    assert.isNull(check('🦊🐙🌵🍋🚲🎻🦉🍄🪁🧊🥝🪴'))
    assert.isNull(check('kj4 '.repeat(32)))
    assert.equal(check('kj4 '.repeat(32) + 'k'), 'too_long')
  })

  test('refuses common passwords', ({ assert }) => {
    for (const password of [
      'motdepasse123',
      'MotDePasse2026!',
      '123456789012',
      'azertyuiop123',
      'jetaimemaman',
    ]) {
      assert.equal(check(password), 'too_common')
    }
  })

  test('refuses {0}')
    .with(['mon chat dupont 7', 'DUPONTdupont99', 'helene et le lac', 'Hélène au lac 12'])
    .run(({ assert }, password) => {
      assert.equal(check(password), 'contains_name')
    })

  test('does not bother people with a short name', ({ assert }) => {
    const li = { login: 'li.wu', firstName: 'Li', lastName: 'Wu' }
    assert.isNull(check('la lionne wusla bleue', li))
    assert.equal(check('je suis li.wu 2026', li), 'contains_name')
  })
})

test.group('PasswordService | hash', () => {
  test('accepts an accent typed on any computer', async ({ assert }) => {
    const stored = await service.hash('\u00e9t\u00e9 sans fin 42')
    assert.isTrue(await service.verify(stored, 'e\u0301te\u0301 sans fin 42'))
    assert.isFalse(await service.verify(stored, 'ete sans fin 42'))
  })

  test('counts the spaces around', async ({ assert }) => {
    const stored = await service.hash(' kj4 zqv8 wxm')
    assert.isFalse(await service.verify(stored, 'kj4 zqv8 wxm'))
  })

  test('uses 5 passes, and accepts the former setting', async ({ assert }) => {
    assert.match(await service.hash('kj4 zqv8 wxm'), /^\$scrypt\$n=16384,r=8,p=5\$/)
    const former = await new Scrypt({ cost: 16384, parallelization: 1 }).make('kj4 zqv8 wxm')
    assert.isTrue(await service.verify(former, 'kj4 zqv8 wxm'))
  })

  test('works as much without any password', async ({ assert, cleanup }) => {
    const original = hash.verify
    const seen: string[] = []
    hash.verify = function (stored, plain) {
      seen.push(stored)
      return original.call(this, stored, plain)
    }
    cleanup(() => {
      hash.verify = original
    })
    assert.isFalse(await service.verify(null, 'kj4 zqv8 wxm'))
    assert.lengthOf(seen, 1)
    assert.match(seen[0], /^\$scrypt\$n=16384,r=8,p=5\$/)
  })
})
