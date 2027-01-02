import { manyToMany } from '@adonisjs/lucid/orm'
import type { ManyToMany } from '@adonisjs/lucid/types/relations'
import type { OrientationStage } from '#contracts/orientation'
import { OrientationRequestSchema } from '#database/schema'
import Subject from '#models/subject'

/**
 * What a pupil asks for a year, at a stage. The first rank is what they want most.
 */
export default class OrientationRequest extends OrientationRequestSchema {
  declare stage: OrientationStage

  @manyToMany(() => Subject, { pivotTable: 'orientation_request_subjects' })
  declare subjects: ManyToMany<typeof Subject>
}
