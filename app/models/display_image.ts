import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { DisplayImageSchema } from '#database/schema'
import StoredFile from '#models/stored_file'

/**
 * Picture made for everybody who passes by: whoever has its address can open it
 */
export default class DisplayImage extends DisplayImageSchema {
  @belongsTo(() => StoredFile, { foreignKey: 'fileId' })
  declare file: BelongsTo<typeof StoredFile>
}
