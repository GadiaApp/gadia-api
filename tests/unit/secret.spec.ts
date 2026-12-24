import { test } from '@japa/runner'
import { hashToken, keyedHash, newToken } from '#services/secret'

test.group('Secrets', () => {
  test('creates tokens of 256 bits, all different', ({ assert }) => {
    const tokens = Array.from({ length: 100 }, newToken)
    assert.equal(new Set(tokens).size, 100)
    for (const token of tokens) assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  })

  test('hashes a token without keeping it', ({ assert }) => {
    assert.equal(
      hashToken('abc'),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
  })

  test('depends on the purpose, the value and the key', ({ assert }) => {
    const hashes = [
      keyedHash('code', 'abc'),
      keyedHash('login', 'abc'),
      keyedHash('code', 'abd'),
      keyedHash('code', 'abc', 'another key'),
      keyedHash('cod', 'eabc'),
    ]
    assert.equal(new Set(hashes).size, hashes.length)
    assert.equal(keyedHash('code', 'abc'), hashes[0])
    for (const value of hashes) assert.match(value, /^[0-9a-f]{64}$/)
  })
})
