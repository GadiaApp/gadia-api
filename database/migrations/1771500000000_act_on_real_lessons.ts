import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

const LINKS = ['timetable_id', 'lesson_id', 'course_id']

function addPeriod(table: Knex.CreateTableBuilder) {
  table.date('starts_on').notNullable()
  table.integer('start_minute').notNullable()
  table.date('ends_on').notNullable()
  table.integer('end_minute').notNullable()
  table.check('(starts_on, start_minute) < (ends_on, end_minute)')
  table.check('start_minute between 0 and 1440 and end_minute between 0 and 1440')
}

/**
 * What can happen to a real lesson: one that no timetable has, one that takes the pupils of
 * another, a room that is not told yet, and a word for the pupils. Rooms and equipment can also be
 * closed or booked for a period, and a teacher can be asked elsewhere.
 */
export default class extends BaseSchema {
  async up() {
    this.changeOccurrences()
    this.schema.alterTable('lessons', (table) => {
      table.boolean('is_room_pending').notNullable().defaultTo(false)
      table.check('needs_room or not is_room_pending', [], 'lessons_pending_room_is_needed')
    })
    this.schema.alterTable('former_occurrences', (table) => {
      table.boolean('is_extra').notNullable().defaultTo(false)
      table.boolean('is_room_pending').notNullable().defaultTo(false)
      table.string('title').nullable()
    })
    this.schema.alterTable('teacher_absences', (table) => {
      table.string('kind').notNullable().defaultTo('absence')
      table.string('title').nullable()
      table.check(
        `(kind = 'absence' and title is null)
         or (kind = 'duty' and title is not null and sealed_reason is null)`,
        [],
        'teacher_absences_title'
      )
    })
    this.createEquipment()
    this.createBookings()
  }

  async down() {
    this.schema.dropTable('bookings')
    this.schema.dropTable('equipment')
    this.schema.alterTable('teacher_absences', (table) => table.dropColumns('kind', 'title'))
    this.schema.alterTable('former_occurrences', (table) =>
      table.dropColumns('is_extra', 'is_room_pending', 'title')
    )
    this.schema.alterTable('lessons', (table) => table.dropColumn('is_room_pending'))
    this.schema.raw('delete from occurrences where is_extra')
    this.schema.alterTable('occurrences', (table) => {
      table.dropColumns('is_extra', 'is_room_pending', 'title', 'note', 'replaced_by_id')
      table.dropForeign('school_year_id')
    })
    for (const column of LINKS)
      this.schema.alterTable('occurrences', (table) => table.dropNullable(column))
  }

  private changeOccurrences() {
    for (const column of LINKS)
      this.schema.alterTable('occurrences', (table) => table.setNullable(column))
    this.schema.alterTable('occurrences', (table) => {
      table.boolean('is_extra').notNullable().defaultTo(false)
      table.boolean('is_room_pending').notNullable().defaultTo(false)
      table.string('title').nullable()
      table.string('note').nullable()
      table
        .uuid('replaced_by_id')
        .nullable()
        .references('id')
        .inTable('occurrences')
        .onDelete('SET NULL')
        .index()
      table.foreign('school_year_id').references('id').inTable('school_years')
      table.check(
        'num_nulls(timetable_id, lesson_id, course_id) = case when is_extra then 3 else 0 end',
        [],
        'occurrences_extra_has_no_timetable'
      )
      table.check('is_extra or title is null', [], 'occurrences_title_of_extra')
      table.check('replaced_by_id is null or is_cancelled', [], 'occurrences_replaced_is_cancelled')
    })
  }

  private createEquipment() {
    this.schema.createTable('equipment', (table) => {
      table.uuid('id').primary()
      table.string('name').notNullable()
      table.boolean('is_active').notNullable().defaultTo(true)
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
    this.schema.raw('create unique index equipment_name on equipment (lower(name))')
  }

  /**
   * A closure stops a room for everybody. A booking is asked, then accepted or not.
   */
  private createBookings() {
    this.schema.createTable('bookings', (table) => {
      table.uuid('id').primary()
      table.uuid('room_id').nullable().references('id').inTable('rooms').index()
      table.uuid('equipment_id').nullable().references('id').inTable('equipment').index()
      addPeriod(table)
      table.string('kind').notNullable()
      table.string('state').notNullable()
      table.string('title').notNullable()
      table.uuid('asked_by').notNullable().references('id').inTable('people').index()
      table.uuid('decided_by').nullable().references('id').inTable('people')
      table.timestamp('decided_at').nullable()
      table.integer('version').notNullable().defaultTo(1)
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.index(['ends_on', 'starts_on'])
      table.check('num_nonnulls(room_id, equipment_id) = 1')
      table.check("kind in ('closure', 'booking') and state in ('asked', 'accepted', 'refused')")
      table.check("kind = 'booking' or state = 'accepted'")
      table.check("(state = 'asked') = (decided_by is null)")
      table.check('(decided_by is null) = (decided_at is null)')
    })
  }
}
