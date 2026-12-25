import { BaseSchema } from '@adonisjs/lucid/schema'

const FILL = `
  insert into subject_teachers (subject_id, teacher_id)
  select distinct courses.subject_id, teachings.teacher_id
  from teachings join courses on courses.id = teachings.course_id
`

/**
 * Who can teach a subject, to be chosen faster. It gives no access: only a
 * course does. Those who already teach are the first ones.
 */
export default class extends BaseSchema {
  protected tableName = 'subject_teachers'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table
        .uuid('subject_id')
        .notNullable()
        .references('id')
        .inTable('subjects')
        .onDelete('CASCADE')
      table.uuid('teacher_id').notNullable().references('id').inTable('people').index()
      table.primary(['subject_id', 'teacher_id'])
    })
    this.schema.raw(FILL)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
