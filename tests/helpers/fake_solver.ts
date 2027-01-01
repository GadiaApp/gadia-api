import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gunzipSync } from 'node:zlib'

export const FAKE_SOLVER_KEY = 'gadia_key_for_the_tests_only'

export interface SolverRequest {
  method: string
  path: string
  headers: IncomingHttpHeaders

  /**
   * What travelled, once decompressed
   */
  text: string
}

export type SolverAnswer = (response: ServerResponse, request: SolverRequest) => void

export const CAPABILITIES = {
  engineVersion: '0.1.0',
  protocolVersions: ['1.0'],
  kinds: ['timetable'],
  preferences: [
    { code: 'profile_gaps', weight: 10 },
    { code: 'previous_changes', weight: 4 },
  ],
  limits: {
    calculationSeconds: 600,
    repairMilliseconds: 3000,
    requestBytes: 5_000_000,
    decompressedBytes: 20_000_000,
    sessions: 5000,
    teachers: 1000,
    groups: 2000,
    profiles: 5000,
    rooms: 1000,
    keptCalculations: 5,
  },
}

/**
 * A solver that also improves a timetable without making anybody lose
 */
export const PROTECTING = { ...CAPABILITIES, protections: ['students', 'teachers'] }

export const answerJson =
  (body: object, status = 200): SolverAnswer =>
  (response) =>
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))

/**
 * Stands for the solver: it keeps every request, and answers as told.
 */
export async function startFakeSolver(answer: SolverAnswer = answerJson({ explanations: [] })) {
  const requests: SolverRequest[] = []
  const server = createServer(async (incoming, response) => {
    const parts: Buffer[] = []
    for await (const part of incoming) parts.push(part)
    const raw = Buffer.concat(parts)
    const { headers, method = '', url = '' } = incoming
    const text = (headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString('utf8')
    const request = { method, path: url, headers, text }
    requests.push(request)
    answer(response, request)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo

  const stop = () => {
    server.closeAllConnections()
    server.close()
  }
  return { settings: { url: `http://127.0.0.1:${port}`, key: FAKE_SOLVER_KEY }, requests, stop }
}
