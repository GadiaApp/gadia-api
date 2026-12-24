import { test } from '@japa/runner'
import { codeAt, matchingStep, newSecret } from '#services/totp'

/**
 * Secret of the examples of RFC 6238, "12345678901234567890" in base32
 */
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'

test.group('One-time codes', () => {
  test('gives the codes of the standard')
    .with([
      [59, '287082'],
      [1111111109, '081804'],
      [1111111111, '050471'],
      [1234567890, '005924'],
      [2000000000, '279037'],
      [20000000000, '353130'],
    ] as [number, string][])
    .run(({ assert }, [seconds, code]) => {
      assert.equal(codeAt(SECRET, Math.floor(seconds / 30)), code)
    })

  test('makes secrets of 160 bits', ({ assert }) => {
    assert.match(newSecret(), /^[A-Z2-7]{32}$/)
    assert.notEqual(newSecret(), newSecret())
  })

  test('accepts the codes just before and just after, and no other', ({ assert }) => {
    const step = 40_000_000
    const now = step * 30_000 + 12_000
    const found = [-2, -1, 0, 1, 2].map((gap) =>
      matchingStep(SECRET, codeAt(SECRET, step + gap), now)
    )
    assert.deepEqual(found, [null, step - 1, step, step + 1, null])
  })

  test('refuses what is not a code', ({ assert }) => {
    for (const typed of ['', '12', '1234567', 'abcdef', '１２３４５６']) {
      assert.isNull(matchingStep(SECRET, typed, 0))
    }
  })
})
