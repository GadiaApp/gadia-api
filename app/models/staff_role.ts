import { belongsTo, column, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, ManyToMany } from '@adonisjs/lucid/types/relations'
import { dayColumn } from '#models/day_column'
import Level from '#models/level'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'

export type StaffRoleName = 'supervisor' | 'school_life' | 'management' | 'admin'

export default class StaffRole extends UuidModel {
  @column()
  declare personId: string

  @column()
  declare role: StaffRoleName

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string | null

  @belongsTo(() => Person)
  declare person: BelongsTo<typeof Person>

  /**
   * Levels the role is limited to. Without any, it covers the whole school.
   */
  @manyToMany(() => Level, { pivotTable: 'staff_role_levels' })
  declare levels: ManyToMany<typeof Level>
}
