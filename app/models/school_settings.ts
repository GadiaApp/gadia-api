import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { SchoolSettingSchema } from '#database/schema'
import StoredFile from '#models/stored_file'

/**
 * What everybody sees of the school, before the sign-in too
 */
export default class SchoolSettings extends SchoolSettingSchema {
  static table = 'school_settings'

  /**
   * Given by the ministry, once an import was confirmed
   */
  declare officialCode: string | null

  @belongsTo(() => StoredFile, { foreignKey: 'logoId' })
  declare logo: BelongsTo<typeof StoredFile>
}
