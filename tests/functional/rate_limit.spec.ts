import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'

test.group('Rate limit', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('answers, then refuses requests above the limit', async ({ client, assert }) => {
    for (let i = 0; i < 5; i++) {
      const response = await client.get('/api')
      response.assertStatus(200)
    }

    const refused = await client.get('/api')
    refused.assertStatus(429)
    assert.isAbove(Number(refused.header('retry-after')), 0)
  })
})
