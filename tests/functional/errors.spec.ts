/**
 * Uses a route of its own, because the body is only read on known routes.
 */
import { test } from '@japa/runner'
import vine from '@vinejs/vine'
import { Exception } from '@adonisjs/core/exceptions'
import router from '@adonisjs/core/services/router'
import testUtils from '@adonisjs/core/services/test_utils'
import HttpExceptionHandler from '#exceptions/handler'

const person = vine.create({
  firstName: vine.string().minLength(2),
  contacts: vine.array(vine.object({ email: vine.string().email() })),
})

router.post('/api/test/errors', () => ({}))

/**
 * Answers to an error as the server does
 */
async function answer(error: unknown) {
  const ctx = await testUtils.createHttpContext()
  await new HttpExceptionHandler().handle(error, ctx)
  return ctx.response
}

test.group('Errors', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('lists every refused field', async ({ assert }) => {
    const ctx = await testUtils.createHttpContext()
    ctx.request.updateBody({ firstName: 'A', contacts: [{ email: 'nobody' }] })
    const error = await ctx.request.validateUsing(person).catch((failure) => failure)

    const response = await answer(error)
    assert.equal(response.getStatus(), 422)
    const { fields } = response.getBody().error
    assert.deepEqual(
      fields.map(({ field, rule }: { field: string; rule: string }) => [field, rule]),
      [
        ['firstName', 'minLength'],
        ['contacts.0.email', 'email'],
      ]
    )
    assert.notInclude(JSON.stringify(response.getBody()), 'nobody')
  })

  test('answers 404 with the code of the framework', async ({ client }) => {
    const response = await client.get('/api/unknown')
    response.assertStatus(404)
    response.assertBodyContains({ success: false, error: { code: 'E_ROUTE_NOT_FOUND' } })
  })

  test('refuses a body that is not valid JSON', async ({ client }) => {
    const response = await client
      .post('/api/test/errors')
      .header('content-type', 'application/json')
      .setup((request) => {
        request.request.serialize(() => '{"firstName": ')
      })
      .json({})
    response.assertStatus(400)
    response.assertBodyContains({ success: false, error: { status: 400 } })
  })

  test('ignores the headers of the errors of a library', async ({ assert }) => {
    const headers = { 'set-cookie': 'x', 'x-inner': 'x' }
    const response = await answer(Object.assign(new Error('refused'), { status: 403, headers }))
    assert.equal(response.getStatus(), 403)
    assert.isUndefined(response.getHeader('set-cookie'))
    assert.isUndefined(response.getHeader('x-inner'))
  })

  test('keeps the headers of the errors of the application', async ({ assert }) => {
    const error = Object.assign(new Exception('Later', { status: 429 }), {
      headers: { 'retry-after': '5' },
    })
    const response = await answer(error)
    assert.equal(response.getHeader('retry-after'), '5')
  })

  test('reports an error with an impossible status', async ({ assert }) => {
    class Handler extends HttpExceptionHandler {
      level(error: unknown) {
        return this.getErrorLogLevel(error)
      }
    }
    const handler = new Handler()
    assert.equal(handler.level(Object.assign(new Error(), { status: 200 })), 'error')
    assert.equal(handler.level(Object.assign(new Error(), { status: '404' })), 'error')
    assert.equal(handler.level(Object.assign(new Error(), { status: 404 })), 'debug')
  })
})
