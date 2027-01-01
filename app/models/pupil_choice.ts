import { belongsTo, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, ManyToMany } from '@adonisjs/lucid/types/relations'
import { PupilChoiceSchema } from '#database/schema'
import Person from '#models/person'
import Subject from '#models/subject'

/**
 * Level where a pupil will be during a year, and the subjects that they chose for it
 */
export default class PupilChoice extends PupilChoiceSchema {
  @belongsTo(() => Person, { foreignKey: 'pupilId' })
  declare pupil: BelongsTo<typeof Person>

  @manyToMany(() => Subject, { pivotTable: 'pupil_choice_subjects' })
  declare subjects: ManyToMany<typeof Subject>
}
