import { belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import Enrolment from '#models/enrolment'
import Level from '#models/level'
import SchoolYear from '#models/school_year'
import Teaching from '#models/teaching'
import UuidModel from '#models/uuid_model'

export type GroupKind = 'class' | 'group'

/**
 * A class, or a group that can mix pupils of several classes.
 */
export default class Group extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare kind: GroupKind

  @column()
  declare name: string

  @column()
  declare levelId: string | null

  @belongsTo(() => SchoolYear)
  declare schoolYear: BelongsTo<typeof SchoolYear>

  @belongsTo(() => Level)
  declare level: BelongsTo<typeof Level>

  @hasMany(() => Enrolment)
  declare enrolments: HasMany<typeof Enrolment>

  @hasMany(() => Teaching)
  declare teachings: HasMany<typeof Teaching>
}
