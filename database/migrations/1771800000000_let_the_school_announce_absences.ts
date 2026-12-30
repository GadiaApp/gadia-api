import { BaseSchema } from '@adonisjs/lucid/schema'

const EXPLAINED = 'absence_statements_explained_check'

/**
 * A family often calls the school instead of writing: the school life then notes the absence for
 * them. It can also only say until when a pupil is away, and that explains nothing.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('absence_statements', (table) => {
      table.boolean('is_from_school').notNullable().defaultTo(false)
    })
    this.schema.raw('alter table absence_statements drop constraint absence_statements_check2')
    this.schema.raw(
      `alter table absence_statements add constraint ${EXPLAINED}
       check (is_from_school or reason_id is not null or text is not null)`
    )
  }

  async down() {
    this.schema.raw('delete from absence_statements where reason_id is null and text is null')
    this.schema.raw(`alter table absence_statements drop constraint ${EXPLAINED}`)
    this.schema.raw(
      `alter table absence_statements add constraint absence_statements_check2
       check (reason_id is not null or text is not null)`
    )
    this.schema.alterTable('absence_statements', (table) => {
      table.dropColumn('is_from_school')
    })
  }
}
