import { belongsTo, column, hasMany, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import type { IncidentState } from '#contracts/pupil_record'
import { IncidentSchema } from '#database/schema'
import IncidentKind from '#models/incident_kind'
import Measure from '#models/measure'
import Person from '#models/person'

/**
 * Something that happened, sometimes between several pupils. No family ever reads it.
 */
export default class Incident extends IncidentSchema {
  @column()
  declare state: IncidentState

  @belongsTo(() => IncidentKind, { foreignKey: 'kindId' })
  declare kind: BelongsTo<typeof IncidentKind>

  @belongsTo(() => Person, { foreignKey: 'authorId' })
  declare author: BelongsTo<typeof Person>

  @manyToMany(() => Person, {
    pivotTable: 'incident_people',
    pivotRelatedForeignKey: 'pupil_id',
    pivotColumns: ['part', 'is_reported'],
  })
  declare people: ManyToMany<typeof Person>

  @hasMany(() => Measure)
  declare measures: HasMany<typeof Measure>
}
