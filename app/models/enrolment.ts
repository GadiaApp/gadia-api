import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { EnrolmentSchema } from '#database/schema'
import Group, { type GroupKind } from '#models/group'
import Person from '#models/person'

export default class Enrolment extends EnrolmentSchema {
  /**
   * Copied from the group, so that PostgreSQL can refuse a second class
   */
  declare kind: GroupKind

  @belongsTo(() => Person, { foreignKey: 'pupilId' })
  declare pupil: BelongsTo<typeof Person>

  @belongsTo(() => Group)
  declare group: BelongsTo<typeof Group>
}
