import { test } from '@japa/runner'
import { assertSchemaIsCurrent } from '#providers/schema_guard_provider'

test.group('Schema guard', () => {
  test('accepts an up to date database', ({ assert }) => {
    assert.doesNotThrow(() => assertSchemaIsCurrent('current'))
  })

  test('asks to migrate an older database', ({ assert }) => {
    assert.throws(() => assertSchemaIsCurrent('behind'), /migrate/)
  })

  test('refuses a database used by a newer version', ({ assert }) => {
    assert.throws(() => assertSchemaIsCurrent('ahead'), /newer version/)
  })
})
