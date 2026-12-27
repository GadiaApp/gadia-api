import { test } from '@japa/runner'
import ace from '@adonisjs/core/services/ace'
import config from '@adonisjs/core/services/config'
import { answerJson, CAPABILITIES, startFakeSolver } from '#tests/helpers/fake_solver'
import type { SolverAnswer } from '#tests/helpers/fake_solver'

const KEY = 'gadia_secret_never_shown'

test.group('Check of the solver from the server', (group) => {
  group.each.teardown(() => config.set('solver.server', null))

  test('tells when this school has none', async ({ assert }) => {
    const command = await ace.exec('solver:check', [])
    command.assertFailed()
    assert.match(command.error.message, /^missing: /)
  })

  test('accepts a solver that knows the key', async ({ assert, cleanup }) => {
    const solver = await startFakeSolver(answerJson(CAPABILITIES))
    cleanup(solver.stop)
    config.set('solver.server', { ...solver.settings, key: KEY })
    const command = await ace.exec('solver:check', [])
    command.assertSucceeded()
    assert.deepEqual(
      solver.requests.map(({ path, headers }) => [path, headers.authorization]),
      [['/v1/capabilities', `Bearer ${KEY}`]]
    )
  })

  test('names the problem: {reason}')
    .with([
      { reason: 'key', answer: answerJson({ code: 'unauthorized' }, 401) },
      { reason: 'connection', answer: answerJson({ page: 'something else' }) },
      { reason: 'version', answer: answerJson({ ...CAPABILITIES, protocolVersions: ['9.0'] }) },
    ] as { reason: string; answer: SolverAnswer }[])
    .run(async ({ assert, cleanup }, { reason, answer }) => {
      const solver = await startFakeSolver(answer)
      cleanup(solver.stop)
      config.set('solver.server', { ...solver.settings, key: KEY })
      const command = await ace.exec('solver:check', [])
      command.assertFailed()
      assert.isTrue(command.error.message.startsWith(`${reason}: `), command.error.message)
      assert.notInclude(command.error.message, KEY)
    })
})
