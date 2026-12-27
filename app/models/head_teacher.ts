import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { HeadTeacherSchema } from '#database/schema'
import Group from '#models/group'
import Person from '#models/person'

/**
 * Teacher in charge of a class. It gives no right by itself, and a class can
 * have several of them.
 */
export default class HeadTeacher extends HeadTeacherSchema {
  @belongsTo(() => Person, { foreignKey: 'teacherId' })
  declare teacher: BelongsTo<typeof Person>

  @belongsTo(() => Group)
  declare group: BelongsTo<typeof Group>
}
