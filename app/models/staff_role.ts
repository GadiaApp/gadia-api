import { belongsTo, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, ManyToMany } from '@adonisjs/lucid/types/relations'
import { StaffRoleSchema } from '#database/schema'
import Level from '#models/level'
import Person from '#models/person'

export type StaffRoleName = 'supervisor' | 'school_life' | 'management' | 'admin'

export default class StaffRole extends StaffRoleSchema {
  declare role: StaffRoleName

  @belongsTo(() => Person)
  declare person: BelongsTo<typeof Person>

  /**
   * Levels the role is limited to. Without any, it covers the whole school.
   */
  @manyToMany(() => Level, { pivotTable: 'staff_role_levels' })
  declare levels: ManyToMany<typeof Level>
}
