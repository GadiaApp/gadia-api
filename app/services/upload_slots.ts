import { TooManyAttempts } from '#exceptions/sign_in_exceptions'

const MOST_AT_ONCE = 4
const RETRY_AFTER_SECONDS = 10

const running = new Set<string>()

/**
 * Receives a large file, one at a time for each person and a few for everybody: they stay in
 * memory while they arrive, and many of them at once would stop the server.
 */
export async function withUploadSlot<Result>(
  personId: string,
  receive: () => Promise<Result>
): Promise<Result> {
  if (running.has(personId) || running.size >= MOST_AT_ONCE)
    throw new TooManyAttempts(RETRY_AFTER_SECONDS)
  running.add(personId)
  try {
    return await receive()
  } finally {
    running.delete(personId)
  }
}
