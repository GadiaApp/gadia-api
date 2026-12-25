import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import StoredFile from '#models/stored_file'
import UuidModel from '#models/uuid_model'

/**
 * What everybody sees of the school, before the sign-in too
 */
export default class SchoolSettings extends UuidModel {
  static table = 'school_settings'

  @column()
  declare name: string | null

  @column()
  declare logoId: string | null

  /**
   * Given by the ministry, once an import was confirmed
   */
  @column()
  declare officialCode: string | null

  @belongsTo(() => StoredFile, { foreignKey: 'logoId' })
  declare logo: BelongsTo<typeof StoredFile>
}
