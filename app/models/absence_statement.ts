import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { AbsenceStatementSchema } from '#database/schema'
import AbsenceReason from '#models/absence_reason'
import Person from '#models/person'
import StoredFile from '#models/stored_file'

/**
 * What a guardian says about a period when their child is away. Only its author and the school
 * life read it: the other guardian learns that the absence is justified, and nothing more.
 */
export default class AbsenceStatement extends AbsenceStatementSchema {
  @belongsTo(() => Person, { foreignKey: 'authorId' })
  declare author: BelongsTo<typeof Person>

  @belongsTo(() => AbsenceReason, { foreignKey: 'reasonId' })
  declare reason: BelongsTo<typeof AbsenceReason>

  @belongsTo(() => StoredFile, { foreignKey: 'fileId' })
  declare file: BelongsTo<typeof StoredFile>
}
