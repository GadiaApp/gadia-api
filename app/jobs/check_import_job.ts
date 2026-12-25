import db from '@adonisjs/lucid/services/db'
import BaseJob from '#services/base_job'
import ImportPreview from '#services/import/import_preview'

interface Payload {
  importId: string
}

export default class CheckImportJob extends BaseJob<Payload> {
  async handle() {
    await db.transaction((trx) => new ImportPreview(trx).refresh(this.payload.importId))
  }

  async failed(error: Error) {
    await super.failed(error)
    await db.transaction((trx) => new ImportPreview(trx).giveUp(this.payload.importId))
  }
}
