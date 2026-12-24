import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { dayColumn } from '#models/day_column'
import Group, { type GroupKind } from '#models/group'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'

export default class Enrolment extends UuidModel {
  @column()
  declare pupilId: string

  @column()
  declare groupId: string

  /**
   * Copied from the group, so that PostgreSQL can refuse a second class
   */
  @column()
  declare kind: GroupKind

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string | null

  @belongsTo(() => Person, { foreignKey: 'pupilId' })
  declare pupil: BelongsTo<typeof Person>

  @belongsTo(() => Group)
  declare group: BelongsTo<typeof Group>
}
