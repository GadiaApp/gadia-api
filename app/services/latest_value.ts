import logger from '@adonisjs/core/services/logger'

/**
 * After a failure, the service is asked again sooner than usual
 */
const RETRY_MS = 60_000

interface Limits {
  /**
   * Not asked again before
   */
  freshMs: number

  /**
   * Beyond this, the value would mislead: it is better to say nothing
   */
  longestMs: number
}

export interface Dated<Value> {
  value: Value

  /**
   * When it was true, in milliseconds since 1970
   */
  at: number
}

/**
 * Something that another service tells, read again only while a display asks for it. Nobody waits for
 * that service: each one gets what is known, and the next one gets better.
 */
export default class LatestValue<Value> {
  private kept: Dated<Value> | null = null
  private askedAt = 0
  private asking: Promise<void> | null = null

  constructor(
    private readonly name: string,
    private readonly limits: Limits
  ) {}

  get(read: () => Promise<Dated<Value>>): Dated<Value> | null {
    if (!this.asking && Date.now() - this.askedAt >= this.limits.freshMs) {
      this.asking = this.ask(read).finally(() => {
        this.asking = null
      })
    }
    return this.kept && Date.now() - this.kept.at < this.limits.longestMs ? this.kept : null
  }

  /**
   * Ends once what is being asked has come
   */
  async settled() {
    await this.asking
  }

  private async ask(read: () => Promise<Dated<Value>>) {
    this.askedAt = Date.now()
    try {
      this.kept = await read()
    } catch (error) {
      this.askedAt = Date.now() - Math.max(0, this.limits.freshMs - RETRY_MS)
      logger.warn({ err: error }, `${this.name} cannot be read`)
    }
  }
}
