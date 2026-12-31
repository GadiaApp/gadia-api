import { belongsTo, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, ManyToMany } from '@adonisjs/lucid/types/relations'
import { SubstitutionOfferSchema } from '#database/schema'
import Occurrence from '#models/occurrence'
import Person from '#models/person'

/**
 * A lesson that some teachers can take, the first one who answers
 */
export default class SubstitutionOffer extends SubstitutionOfferSchema {
  @belongsTo(() => Occurrence)
  declare occurrence: BelongsTo<typeof Occurrence>

  /**
   * Those who were asked. "pivot_declined_at" tells who cannot come.
   */
  @manyToMany(() => Person, {
    pivotTable: 'substitution_offer_teachers',
    pivotForeignKey: 'offer_id',
    pivotRelatedForeignKey: 'teacher_id',
    pivotColumns: ['declined_at'],
  })
  declare teachers: ManyToMany<typeof Person>
}
