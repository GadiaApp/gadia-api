import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { PlacementWishSchema } from '#database/schema'
import Person from '#models/person'

/**
 * - never: never in the same class
 * - apart: in two classes when it is possible
 * - together: in the same class when it is possible
 */
export const WISH_KINDS = ['never', 'apart', 'together'] as const

export type WishKind = (typeof WISH_KINDS)[number]

/**
 * What the school wants for two pupils when it makes the classes of a year. No family and no
 * teacher ever reads it.
 */
export default class PlacementWish extends PlacementWishSchema {
  @column()
  declare kind: WishKind

  /**
   * Can tell why two pupils do not get on: encrypted, and never sent to the solver
   */
  @column({ serializeAs: null })
  declare sealedReason: Buffer | null

  @belongsTo(() => Person, { foreignKey: 'firstPupilId' })
  declare firstPupil: BelongsTo<typeof Person>

  @belongsTo(() => Person, { foreignKey: 'secondPupilId' })
  declare secondPupil: BelongsTo<typeof Person>
}
