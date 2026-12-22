import { Readable } from 'node:stream'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import CamelCaseResponseMiddleware from '#middleware/camel_case_response_middleware'

const convert = (value: unknown) => CamelCaseResponseMiddleware.convertKeysToCamelCase(value)

test.group('Camel case response', () => {
  test('converts nested keys', ({ assert }) => {
    assert.deepEqual(convert({ first_name: 'A', items: [{ due_at: null }] }), {
      firstName: 'A',
      items: [{ dueAt: null }],
    })
  })

  test('keeps dates', ({ assert }) => {
    const iso = '2026-12-22T00:00:00.000Z'
    assert.deepEqual(convert({ created_at: new Date(iso) }), { createdAt: iso })
    assert.deepEqual(convert({ created_at: DateTime.fromISO(iso, { zone: 'utc' }) }), {
      createdAt: iso,
    })
  })

  test('accepts objects that convert themselves into themselves', ({ assert }) => {
    const value = {
      first_name: 'A',
      toJSON() {
        return this
      },
    }
    assert.propertyVal(convert(value), 'firstName', 'A')
  })

  test('leaves binary content and streams alone', async ({ assert }) => {
    const bytes = Buffer.from('pdf')
    assert.strictEqual(convert(bytes), bytes)

    const ctx = await testUtils.createHttpContext()
    const stream = Readable.from(['pdf'])
    await new CamelCaseResponseMiddleware().handle(ctx, async () => ctx.response.stream(stream))
    assert.isTrue(ctx.response.hasStream)
    assert.isFalse(ctx.response.hasContent)
  })
})
