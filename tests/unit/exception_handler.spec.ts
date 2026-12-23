import { test } from '@japa/runner'
import { errors as vineErrors } from '@vinejs/vine'
import { Exception } from '@adonisjs/core/exceptions'
import HttpExceptionHandler from '#exceptions/handler'

const handler = new HttpExceptionHandler()
const HIDDEN = { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' }

test.group('Exception handler', () => {
  test('hides internal errors from the client', ({ assert }) => {
    const sqlError = Object.assign(new Error('relation "users" does not exist'), { code: '42P01' })
    assert.deepEqual(handler.toBody(sqlError, 'req-1', false), {
      success: false,
      requestId: 'req-1',
      error: { status: 500, ...HIDDEN },
    })
  })

  test('keeps the status of a server error, not its message', ({ assert }) => {
    const error = new Exception('storage at /var/lib', { status: 503, code: 'E_STORAGE' })
    assert.deepEqual(handler.toBody(error, 'req-1', false).error, { status: 503, ...HIDDEN })
  })

  test('shows internal errors in debug mode', ({ assert }) => {
    const body = handler.toBody(new Error('relation "users" does not exist'), 'req-1', true)
    assert.equal(body.error.message, 'relation "users" does not exist')
  })

  test('keeps the message and code of the errors of the application', ({ assert }) => {
    const error = new Exception('Too many requests', { status: 429, code: 'E_TOO_MANY_REQUESTS' })
    assert.deepEqual(handler.toBody(error, 'req-1', false).error, {
      status: 429,
      code: 'E_TOO_MANY_REQUESTS',
      message: 'Too many requests',
    })
  })

  test('names the status when an error of the application has no code', ({ assert }) => {
    const error = new Exception('Unknown class', { status: 404 })
    assert.equal(handler.toBody(error, 'req-1', false).error.code, 'NOT_FOUND')
  })

  test('lists the refused fields without their values', ({ assert }) => {
    const error = new vineErrors.E_VALIDATION_ERROR([
      { field: 'email', rule: 'email', message: 'Invalid email', value: 'alice' },
      { field: 'names.0', rule: 'minLength', message: 'Too short', meta: { min: 2 } },
    ])
    assert.deepEqual(handler.toBody(error, 'req-1', false).error, {
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'Some fields are invalid',
      fields: [
        { field: 'email', rule: 'email', message: 'Invalid email' },
        { field: 'names.0', rule: 'minLength', message: 'Too short' },
      ],
    })
  })

  test('only keeps the status of the errors of a library', ({ assert }) => {
    const error = Object.assign(new Error('/srv/file missing'), { status: 404, code: 'ENOENT' })
    assert.deepEqual(handler.toBody(error, 'req-1', false).error, {
      status: 404,
      code: 'NOT_FOUND',
      message: 'Not Found',
    })
  })

  test('answers 500 to the status {$self}')
    .with([200, 302, 399, 600, 404.5, '404', 'ECONNREFUSED', null, undefined, Number.NaN])
    .run(({ assert }, status) => {
      const plain = Object.assign(new Error('secret'), { status })
      assert.deepEqual(handler.toBody(plain, 'req-1', false).error, { status: 500, ...HIDDEN })

      const own = Object.assign(new Exception('secret'), { status })
      assert.deepEqual(handler.toBody(own, 'req-1', false).error, { status: 500, ...HIDDEN })
    })

  test('answers 500 when what is thrown is not an error: {$self}')
    .with([null, undefined, 'text', 42])
    .run(({ assert }, thrown) => {
      assert.deepEqual(handler.toBody(thrown, 'req-1', false).error, { status: 500, ...HIDDEN })
    })
})
