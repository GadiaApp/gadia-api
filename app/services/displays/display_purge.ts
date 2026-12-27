import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import DisplayImages from '#services/displays/display_images'

export default class DisplayPurge {
  /**
   * Forgets the codes that nobody typed, and the pictures that no display shows.
   */
  async run() {
    return db.transaction(async (trx) => {
      const codes = await trx
        .from('display_requests')
        .where('expires_at', '<=', DateTime.now().toJSDate())
        .delete()
      return { codes, images: await new DisplayImages().purge(trx) }
    })
  }
}
