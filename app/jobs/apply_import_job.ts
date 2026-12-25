import db from '@adonisjs/lucid/services/db'
import BaseJob from '#services/base_job'
import ImportApplication from '#services/import/import_application'

interface Payload {
  importId: string
}

/**
 * Sees the school as it was at the start. When somebody changes the same rows
 * meanwhile, PostgreSQL refuses the import, and the next attempt compares again.
 */
export default class ApplyImportJob extends BaseJob<Payload> {
  async handle() {
    await db.transaction((trx) => new ImportApplication(trx).run(this.payload.importId), {
      isolationLevel: 'repeatable read',
    })
  }

  async failed(error: Error) {
    await super.failed(error)
    await db.transaction((trx) => new ImportApplication(trx).giveUp(this.payload.importId))
  }
}
