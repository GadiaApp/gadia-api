import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { dayColumn } from '#models/day_column'
import Group from '#models/group'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'

export default class Teaching extends UuidModel {
  @column()
  declare teacherId: string

  @column()
  declare groupId: string

  @column()
  declare subject: string

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string | null

  @belongsTo(() => Person, { foreignKey: 'teacherId' })
  declare teacher: BelongsTo<typeof Person>

  @belongsTo(() => Group)
  declare group: BelongsTo<typeof Group>
}
