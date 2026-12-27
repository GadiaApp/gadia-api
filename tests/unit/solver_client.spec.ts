import { randomUUID } from 'node:crypto'
import { inspect } from 'node:util'
import { gzipSync } from 'node:zlib'
import { test } from '@japa/runner'
import type { SolverProblem } from '#contracts/solver'
import SolverClient from '#services/solver/solver_client'
import {
  answerJson,
  CAPABILITIES,
  FAKE_SOLVER_KEY,
  type SolverAnswer,
  startFakeSolver,
} from '#tests/helpers/fake_solver'

const PROBLEM = { cycle: [], days: [] } as unknown as SolverProblem
const refusal = (code: string, status: number, errors: object[] = []) =>
  answerJson({ code, errors }, status)

const FAILURES: { reason: string; answer: SolverAnswer; code: string }[] = [
  { reason: 'a refused key', answer: refusal('unauthorized', 401), code: 'E_SOLVER_KEY_REFUSED' },
  { reason: 'too many requests', answer: refusal('too_many_requests', 429), code: 'E_SOLVER_BUSY' },
  { reason: 'a pause', answer: refusal('unavailable', 503), code: 'E_SOLVER_BUSY' },
  {
    reason: 'another version',
    answer: refusal('invalid_request', 422, [{ code: 'unsupported_version', path: 'x' }]),
    code: 'E_SOLVER_INCOMPATIBLE',
  },
  {
    reason: 'refused data',
    answer: refusal('invalid_request', 422, [{ code: 'invalid_slot', path: 'days.0' }]),
    code: 'E_SOLVER_REFUSED',
  },
  {
    reason: 'a page instead of an answer',
    answer: (response) => response.end('<html>'),
    code: 'E_SOLVER_UNREACHABLE',
  },
  {
    reason: 'an error of a proxy',
    answer: (response) => response.writeHead(502).end('Bad gateway'),
    code: 'E_SOLVER_UNREACHABLE',
  },
  {
    reason: 'an answer that means nothing',
    answer: answerJson({ explanations: [{ code: 'x' }] }),
    code: 'E_SOLVER_UNREACHABLE',
  },
  {
    reason: 'an answer cut in the middle',
    answer: (response) => {
      response.writeHead(200, { 'content-length': '500' })
      response.write('{"explanations"')
      setImmediate(() => response.destroy())
    },
    code: 'E_SOLVER_UNREACHABLE',
  },
  {
    reason: 'another address',
    answer: (response) => response.writeHead(307, { location: 'http://127.0.0.1:1/' }).end(),
    code: 'E_SOLVER_UNREACHABLE',
  },
]

async function failureOf(work: Promise<unknown>): Promise<any> {
  try {
    await work
  } catch (error) {
    return error
  }
  throw new Error('The solver should fail')
}

test.group('Solver client', () => {
  test('sends a compressed problem with the key of the school', async ({ assert, cleanup }) => {
    const solver = await startFakeSolver()
    cleanup(solver.stop)
    const result = await new SolverClient(solver.settings).check(PROBLEM)

    assert.deepEqual(result, { explanations: [] })
    const [{ method, path, headers, text }] = solver.requests
    assert.equal(`${method} ${path}`, 'POST /v1/checks')
    assert.equal(headers.authorization, `Bearer ${FAKE_SOLVER_KEY}`)
    assert.equal(headers['content-encoding'], 'gzip')
    assert.deepEqual(JSON.parse(text), { protocolVersion: '1.0', problem: PROBLEM })
  })

  test('reads the limits of the solver', async ({ assert, cleanup }) => {
    const solver = await startFakeSolver(answerJson(CAPABILITIES))
    cleanup(solver.stop)
    const { limits } = await new SolverClient(solver.settings).readCapabilities()
    assert.equal(limits.sessions, 5000)
  })

  test('refuses a solver that speaks another version', async ({ assert, cleanup }) => {
    const solver = await startFakeSolver(answerJson({ ...CAPABILITIES, protocolVersions: ['2.0'] }))
    cleanup(solver.stop)
    const error = await failureOf(new SolverClient(solver.settings).readCapabilities())
    assert.equal(error.code, 'E_SOLVER_INCOMPATIBLE')
  })

  test('explains {reason}, without the key')
    .with(FAILURES)
    .run(async ({ assert, cleanup }, { answer, code }) => {
      const solver = await startFakeSolver(answer)
      cleanup(solver.stop)
      const error = await failureOf(new SolverClient(solver.settings).check(PROBLEM))
      assert.equal(error.code, code)
      const said = inspect(error, { depth: 10, showHidden: true })
      assert.notInclude(said, FAKE_SOLVER_KEY)
      assert.notInclude(said, solver.settings.url)
    })

  test('reads a hundred causes of each kind, with their lessons', async ({ assert, cleanup }) => {
    const sessionIds = Array.from({ length: 60 }, () => randomUUID())
    const cause = { code: 'x', proven: true, sessionIds, resourceIds: [], rules: [] }
    const solver = await startFakeSolver(answerJson({ explanations: Array(1800).fill(cause) }))
    cleanup(solver.stop)
    const { explanations } = await new SolverClient(solver.settings).check(PROBLEM)
    assert.lengthOf(explanations, 1800)
  })

  test('refuses at once a short answer that hides {$self}')
    .with(['a million wrong names', 'thousands of wrong causes'])
    .run(async ({ assert, cleanup }, trap) => {
      const cause = { code: 'x', proven: true, sessionIds: [], resourceIds: [], rules: [] }
      const explanations =
        trap === 'a million wrong names'
          ? [{ ...cause, sessionIds: Array.from({ length: 900_000 }, () => 0) }]
          : Array.from({ length: 9000 }, () => ({ ...cause, rules: [0, 0, 0, 0, 0, 0, 0, 0] }))
      const body = gzipSync(JSON.stringify({ explanations }))
      const solver = await startFakeSolver((response) =>
        response.writeHead(200, { 'content-encoding': 'gzip' }).end(body)
      )
      cleanup(solver.stop)
      const start = performance.now()
      const error = await failureOf(new SolverClient(solver.settings).check(PROBLEM))
      assert.equal(error.code, 'E_SOLVER_UNREACHABLE')
      assert.isBelow(performance.now() - start, 500)
    })

  test('gives up on an answer that never ends', async ({ assert, cleanup }) => {
    const solver = await startFakeSolver((response) => {
      const part = Buffer.alloc(1024 * 1024, ' ')
      const send = () => {
        while (!response.destroyed && response.write(part));
      }
      response.on('drain', send)
      send()
    })
    cleanup(solver.stop)
    const error = await failureOf(new SolverClient(solver.settings).check(PROBLEM))
    assert.equal(error.code, 'E_SOLVER_UNREACHABLE')
  }).timeout(10_000)

  test('gives up on a solver that does not answer', async ({ assert, cleanup }) => {
    const solver = await startFakeSolver(() => {})
    cleanup(solver.stop)
    const error = await failureOf(
      new SolverClient(solver.settings, { quickMs: 100 }).readCapabilities()
    )
    assert.equal(error.code, 'E_SOLVER_UNREACHABLE')
  })
})
