import BaseJob from '#services/base_job'

/**
 * Always fails. Test only.
 */
export default class FailingJob extends BaseJob<Record<string, never>> {
  static options = { maxRetries: 0 }

  async handle() {
    throw new Error('Broken on purpose')
  }
}
