import logger from '@adonisjs/core/services/logger'
import { Job } from '@adonisjs/queue'

/**
 * Parent of every job. The queue does not log the jobs that fail: without
 * these messages, a nightly task could stop working unnoticed.
 */
export default abstract class BaseJob<Payload> extends Job<Payload> {
  abstract handle(): Promise<void>

  async execute() {
    try {
      await this.handle()
    } catch (error) {
      const { name, jobId, attempt } = this.context
      logger.warn({ err: error, jobId, attempt }, `Job ${name}: attempt failed`)
      throw error
    }
  }

  /**
   * Called once, after the last attempt
   */
  async failed(error: Error) {
    const { name, jobId } = this.context
    logger.error({ err: error, jobId }, `Job ${name} failed for good`)
  }
}
