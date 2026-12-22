import { setTimeout as delay } from 'node:timers/promises'

/**
 * Rejects when the work takes longer than the given time. The work itself is
 * not interrupted.
 */
export async function withDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  const timer = new AbortController()
  const timeout = delay(ms, undefined, { signal: timer.signal }).then(() => {
    throw new Error(`No answer from the ${what} after ${ms} ms`)
  })
  try {
    return await Promise.race([work, timeout])
  } finally {
    timer.abort()
  }
}
