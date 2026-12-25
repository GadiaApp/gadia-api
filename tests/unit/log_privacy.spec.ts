import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import { LoggerFactory } from '@adonisjs/core/factories/logger'
import loggerConfig from '#config/logger'
import { safeError } from '#services/safe_error'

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
      db.table('missing_table').multiInsert([{ email }, { email }]),
      db.transaction((trx) => trx.table('missing_table').multiInsert([{ email }])),
    ])

    for (const failure of failures) {
      const message = failure.status === 'rejected' ? String(failure.reason.message) : ''
      assert.include(message, 'missing_table')
      assert.notInclude(message, email)
    }
  })

  test('hides the value refused by the database, logged {$self}')
    .with(['by the framework', 'alone', 'as a cause', 'inside another message', 'in a group'])
    .run(async ({ assert }, label) => {
      const email = 'alice@example.org'
      const error = await db
        .rawQuery('select cast(? as integer)', [email])
        .then(() => assert.fail('the query should fail'))
        .catch((failure) => failure)
      assert.include(error.message, email)

      const lines: string[] = []
      const { redact, hooks } = loggerConfig.loggers.app
      const logger = new LoggerFactory()
        .merge({ enabled: true, redact, hooks })
        .pushLogsTo(lines)
        .create()

      if (label === 'by the framework') logger.error({ err: error, id: 1 }, error.message)
      if (label === 'alone') logger.error(error)
      if (label === 'as a cause') logger.error({ err: new Error('Job failed', { cause: error }) })
      if (label === 'inside another message') {
        const wrapper = new Error(`Job failed: ${error.message}`, { cause: error })
        logger.error({ err: wrapper }, wrapper.message)
      }
      if (label === 'in a group') logger.error({ err: new AggregateError([error], 'Jobs failed') })

      assert.lengthOf(lines, 1)
      assert.include(lines[0], '22P02')
      assert.notInclude(lines[0], 'alice')
      assert.match(JSON.parse(lines[0]).err.stack, /\n\s+at /)
    })

  test('hides the value of a broken constraint', async ({ assert }) => {
    const error = Object.assign(new Error('Key (email)=(alice) already exists'), {
      code: '23505',
      where: 'COPY users, line 1: alice',
      constraint: 'accounts_email_unique',
    })
    const line = JSON.stringify(Object.getOwnPropertyDescriptors(safeError(error)))
    assert.notInclude(line, 'alice')
    assert.include(line, 'accounts_email_unique')
  })

  test('hides a value that looks like a line of the stack', async ({ assert }) => {
    const error = await db
      .rawQuery('select cast(? as integer)', ['note\n    at bob@example.org'])
      .then(() => assert.fail('the query should fail'))
      .catch((failure) => failure)

    const { stack } = safeError(error) as Error
    assert.include(stack, '22P02')
    assert.match(stack!, /\n\s+at /)
    assert.notInclude(stack, 'bob')
  })

  test('leaves other errors as they are', ({ assert }) => {
    const error = Object.assign(new Error('relation "users" does not exist'), { code: '42P01' })
    assert.strictEqual(safeError(error), error)
    assert.equal(safeError('text'), 'text')

    const loop = new Error('loop')
    loop.cause = loop
    assert.strictEqual(safeError(loop), loop)
  })
})
