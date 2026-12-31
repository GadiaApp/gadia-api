import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A teacher who goes out with a class is asked for elsewhere, until the outing is removed
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('teacher_absences', (table) => {
      table
        .uuid('group_absence_id')
        .nullable()
        .references('id')
        .inTable('group_absences')
        .onDelete('CASCADE')
        .index()
      table.check(
        "group_absence_id is null or kind = 'duty'",
        [],
        'teacher_absences_escorts_have_a_duty'
      )
    })
  }

  async down() {
    this.schema.alterTable('teacher_absences', (table) => table.dropColumn('group_absence_id'))
  }
}
