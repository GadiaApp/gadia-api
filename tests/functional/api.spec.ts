import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'

test.group('API', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('presents itself under /api', async ({ client }) => {
    const response = await client.get('/api')
    response.assertStatus(200)
    response.assertBodyContains({ success: true, data: { name: 'gadia', version: 'dev' } })
  })

  test('answers 404 with the common error shape', async ({ client }) => {
    const response = await client.get('/api/inconnu')
    response.assertStatus(404)
    response.assertBodyContains({ success: false, error: { status: 404 } })
  })

  test('does not open the API to another origin', async ({ client, assert }) => {
    const response = await client.get('/api').header('origin', 'https://evil.example')
    assert.isUndefined(response.header('access-control-allow-origin'))
  })
})
