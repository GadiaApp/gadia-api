import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import { LoggerFactory } from '@adonisjs/core/factories/logger'
import loggerConfig from '#config/logger'

test.group('Log privacy', () => {
  test('masks credentials and database error details', ({ assert }) => {
    const lines: string[] = []
    const logger = new LoggerFactory()
      .merge({ enabled: true, redact: loggerConfig.loggers.app.redact })
      .pushLogsTo(lines)
      .create()

    logger.error({
      headers: { 'authorization': 'Bearer abc', 'cookie': 'sid=abc', 'set-cookie': 'sid=abc' },
      err: Object.assign(new Error('duplicate key'), { detail: 'Key (email)=(abc) exists' }),
    })

    assert.lengthOf(lines, 1)
    assert.notInclude(lines[0], 'abc')
    assert.include(lines[0], 'duplicate key')
  })

  test('keeps query values out of database errors', async ({ assert }) => {
    const email = 'alice@example.org'
    const failures = await Promise.allSettled([
      db.rawQuery('select ? from missing_table', [email]),
      db.table('missing_table').insert({ email }),
      db.from('missing_table').where('email', email),
    ])

    for (const failure of failures) {
      const message = failure.status === 'rejected' ? String(failure.reason.message) : ''
      assert.include(message, 'missing_table')
      assert.notInclude(message, email)
    }
  })
})
