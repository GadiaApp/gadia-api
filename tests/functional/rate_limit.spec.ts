import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'

test.group('Rate limit', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('answers, then refuses requests above the limit', async ({ client }) => {
    for (let i = 0; i < 5; i++) {
      const response = await client.get('/')
      response.assertStatus(200)
    }

    const refused = await client.get('/')
    refused.assertStatus(429)
  })
})
