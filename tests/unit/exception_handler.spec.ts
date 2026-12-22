import { test } from '@japa/runner'
import { Exception } from '@adonisjs/core/exceptions'
import HttpExceptionHandler from '#exceptions/handler'

const handler = new HttpExceptionHandler()

test.group('Exception handler', () => {
  test('hides internal errors from the client', ({ assert }) => {
    const sqlError = Object.assign(new Error('relation "users" does not exist'), { code: '42P01' })

    assert.deepEqual(handler.toBody(sqlError, 'req-1', false), {
      success: false,
      requestId: 'req-1',
      error: {
        status: 500,
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred',
      },
    })
  })

  test('shows internal errors in debug mode', ({ assert }) => {
    const body = handler.toBody(new Error('relation "users" does not exist'), 'req-1', true)
    assert.equal(body.error.message, 'relation "users" does not exist')
  })

  test('keeps the message and code of client errors', ({ assert }) => {
    const error = new Exception('Too many requests', { status: 429, code: 'E_TOO_MANY_REQUESTS' })
    const body = handler.toBody(error, 'req-1', false)

    assert.equal(body.error.status, 429)
    assert.equal(body.error.code, 'E_TOO_MANY_REQUESTS')
    assert.equal(body.error.message, 'Too many requests')
  })
})
