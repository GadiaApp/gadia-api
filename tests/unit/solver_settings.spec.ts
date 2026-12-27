import { test } from '@japa/runner'
import { readSolverSettings } from '#services/solver/solver_settings'

const KEY = 'a-key-that-stays-secret'

test.group('Solver settings', () => {
  test('are optional', ({ assert }) => {
    assert.isNull(readSolverSettings({}))
    assert.isNull(readSolverSettings({ url: '', key: '' }))
  })

  test('accept {$self}')
    .with(['https://solver.example.org', 'https://solver.example.org/', 'http://127.0.0.1:8080'])
    .run(({ assert }, url) => {
      assert.deepEqual(readSolverSettings({ url, key: KEY }), {
        url: new URL(url).origin,
        key: KEY,
      })
    })

  test('refuse {reason}')
    .with([
      {
        reason: 'a missing key',
        values: { url: 'https://solver.example.org' },
        name: 'SOLVER_KEY',
      },
      { reason: 'a missing address', values: { key: KEY }, name: 'SOLVER_URL' },
      {
        reason: 'a clear connection',
        values: { url: 'http://solver.example.org', key: KEY },
        name: 'SOLVER_URL',
      },
      {
        reason: 'a path',
        values: { url: 'https://solver.example.org/v1', key: KEY },
        name: 'SOLVER_URL',
      },
      {
        reason: 'a password',
        values: { url: 'https://u:p@solver.example.org', key: KEY },
        name: 'SOLVER_URL',
      },
      { reason: 'something else', values: { url: 'solver', key: KEY }, name: 'SOLVER_URL' },
      {
        reason: 'a line break in the key',
        values: { url: 'https://solver.example.org', key: `${KEY}\nx: y` },
        name: 'SOLVER_KEY',
      },
    ])
    .run(({ assert }, { values, name }) => {
      try {
        readSolverSettings(values)
      } catch (error: any) {
        assert.include(error.message, name)
        assert.notInclude(error.message, KEY)
        return
      }
      assert.fail('The settings should be refused')
    })
})
