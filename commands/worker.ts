import { prettyPrintError } from '@adonisjs/core'
import QueueWork from '@adonisjs/queue/commands/queue_work'
import SchemaService from '#services/schema_service'
import { registerSchedules } from '#start/scheduler'

export default class Worker extends QueueWork {
  static commandName = 'worker'
  static description = 'Run background and scheduled jobs'

  /**
   * Exits at once when it cannot start: closing the application first would wait
   * for a query that a frozen database never ends.
   */
  async run() {
    try {
      if (this.app.inProduction) await new SchemaService().assertCurrent()
      await registerSchedules()
    } catch (error) {
      await prettyPrintError(error)
      process.exit(1)
    }
    await super.run()
  }
}
