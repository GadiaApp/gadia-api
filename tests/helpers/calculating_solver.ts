import type {
  SolverCalculationRequest,
  SolverPlacement,
  SolverRepairRequest,
} from '#contracts/solver'
import { answerJson, CAPABILITIES, startFakeSolver } from '#tests/helpers/fake_solver'

const UNKNOWN = answerJson({ code: 'not_found', errors: [] }, 404)

/**
 * Gives each lesson its own hour, one after the other, around those that are
 * locked: right for one class
 */
export function placeInTurn({ problem }: SolverCalculationRequest): SolverPlacement[] {
  const places = problem.days.flatMap(({ id, slots }) =>
    slots.map((_, firstSlot) => ({ dayId: id, firstSlot }))
  )
  const free = places.filter(
    ({ dayId, firstSlot }) =>
      !problem.locks.some((lock) => lock.dayId === dayId && lock.firstSlot === firstSlot)
  )
  return problem.sessions.map(({ id, frequency }) => {
    const lock = problem.locks.find(({ sessionId }) => sessionId === id)
    const weekIds =
      frequency.kind === 'everyWeek' ? problem.cycle.map((week) => week.id) : [frequency.weekIds[0]]
    return lock ?? { sessionId: id, ...free.shift()!, weekIds }
  })
}

/**
 * A solver that remembers its calculations. The test says when one ends, and
 * with which answer.
 */
export async function startCalculatingSolver() {
  const calculations = new Map<string, SolverCalculationRequest>()
  const state = {
    status: 'running',
    unplacedCount: 3,
    isDown: false,
    capabilities: CAPABILITIES as object,
    refusal: null as null | { code: string; status: number },
    result: (request: SolverCalculationRequest): object => ({
      outcome: 'complete',
      placements: placeInTurn(request),
      explanations: [],
    }),
    repair: (() => []) as (request: SolverRepairRequest) => SolverPlacement[][],
  }
  const solver = await startFakeSolver((response, request) => {
    const { method, path, text } = request
    const answer = (body: object, status = 200) => answerJson(body, status)(response, request)
    if (state.isDown) return response.destroy()
    if (state.refusal) return answer({ code: state.refusal.code, errors: [] }, state.refusal.status)
    if (path === '/v1/capabilities') return answer(state.capabilities)
    if (path === '/v1/repairs') {
      const proposals = state.repair(JSON.parse(text)).map((placements) => ({
        movedSessionIds: placements.map(({ sessionId }) => sessionId),
        placements,
        scoreChange: 0,
      }))
      return answer({ outcome: proposals.length > 0 ? 'found' : 'notFoundInTime', proposals })
    }
    if (path === '/v1/calculations') {
      const calculation = JSON.parse(text)
      calculations.set(calculation.id, calculation)
      return answer({ id: calculation.id }, 202)
    }
    const [, , , id, action] = path.split('/')
    const known = calculations.get(id)
    if (!known) return UNKNOWN(response, request)
    if (method === 'DELETE') {
      calculations.delete(id)
      return response.writeHead(204).end()
    }
    if (action === 'stop') {
      state.status = 'finished'
      return answer({ id })
    }
    if (action === 'result') return answer(state.result(known))
    const { status, unplacedCount } = state
    return answer({ id, revision: 1, status, stage: 'placing', best: { unplacedCount } })
  })
  const calls = () => solver.requests.map(({ method, path }) => `${method} ${path.split('/')[2]}`)
  return { ...solver, state, calculations, calls }
}
