import QueueWork from '@adonisjs/queue/commands/queue_work'
import SchemaService from '#services/schema_service'
import { registerSchedules } from '#start/scheduler'

export default class Worker extends QueueWork {
  static commandName = 'worker'
  static description = 'Run background and scheduled jobs'

  async run() {
    try {
      if (this.app.inProduction) await new SchemaService().assertCurrent()
      await registerSchedules()
    } catch (error) {
      /**
       * The command stays alive by default: end the application, or the
       * failed process would never stop
       */
      this.exitCode = 1
      await this.terminate()
      throw error
    }
    await super.run()
  }
}
