import { randomUUID } from 'node:crypto'
import { BaseSchema } from '@adonisjs/lucid/schema'

const GENERIC = [
  { name: 'Réunion', short_name: 'Réunion', colour: 13 },
  { name: 'Permanence', short_name: 'Perm.', colour: 12 },
  { name: 'Vie de classe', short_name: 'Vie classe', colour: 6 },
  { name: 'Devoir commun', short_name: 'DC', colour: 11 },
  { name: 'Examen blanc', short_name: 'Exam. blanc', colour: 14 },
  { name: 'Soutien', short_name: 'Soutien', colour: 8 },
  { name: 'Intervention', short_name: 'Interv.', colour: 10 },
  { name: 'Activité', short_name: 'Activité', colour: 4 },
]

/**
 * What takes place in a school without being taught, such as a meeting. A school that already has a
 * subject of the same name keeps its own.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('subjects', (table) => {
      table.boolean('is_generic').notNullable().defaultTo(false)
    })
    this.defer(async (db) => {
      const known = await db.from('subjects').select('name')
      const names = new Set(known.map(({ name }) => name.trim().toLowerCase()))
      const now = new Date()
      const added = GENERIC.filter(({ name }) => !names.has(name.toLowerCase())).map((one) => ({
        ...one,
        id: randomUUID(),
        is_generic: true,
        created_at: now,
        updated_at: now,
      }))
      if (added.length > 0) await db.table('subjects').multiInsert(added)
    })
  }

  /**
   * Those that a lesson already uses stay, as any other subject.
   */
  async down() {
    this.defer(async (db) => {
      await db.rawQuery(`delete from subjects s where s.is_generic
        and not exists (select from occurrences o where o.subject_id = s.id)
        and not exists (select from courses c where c.subject_id = s.id)`)
    })
    this.schema.alterTable('subjects', (table) => table.dropColumn('is_generic'))
  }
}
