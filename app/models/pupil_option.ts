import { manyToMany } from '@adonisjs/lucid/orm'
import type { ManyToMany } from '@adonisjs/lucid/types/relations'
import { PupilOptionSchema } from '#database/schema'
import Subject from '#models/subject'

/**
 * Options and languages that somebody chose for a pupil and a year. Without any subject, the
 * pupil has none: those of the former year no longer count.
 */
export default class PupilOption extends PupilOptionSchema {
  @manyToMany(() => Subject, { pivotTable: 'pupil_option_subjects' })
  declare subjects: ManyToMany<typeof Subject>
}
