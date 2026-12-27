import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
}

const COUNT_PAGES = `
  create or replace function check_display_pages() returns trigger language plpgsql as $$
  declare
    checked uuid;
    kind_found text;
    total integer;
  begin
    if tg_table_name = 'displays' then checked := new.id;
    elsif tg_op = 'DELETE' then checked := old.display_id;
    else checked := new.display_id;
    end if;
    select kind into kind_found from displays where id = checked;
    if kind_found is null then return null; end if;
    select count(*) into total from display_pages where display_id = checked;
    if (kind_found = 'hall' and total not between 1 and 8)
      or (kind_found = 'door' and total > 0) then
      raise exception 'A display has from one to eight pages, and a door none'
        using errcode = '23514', constraint = 'display_pages_count';
    end if;
    return null;
  end $$`

/**
 * The information displays of the school, what they show, and the messages. A
 * display is not a person: it has its own token, of which only the fingerprint is
 * kept.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('rooms', (table) =>
      table.boolean('is_open_to_pupils').notNullable().defaultTo(false)
    )
    this.schema.alterTable('groups', (table) =>
      table.boolean('is_hidden_on_displays').notNullable().defaultTo(false)
    )
    this.createDisplays()
    this.createPages()
    this.createMessages()
  }

  async down() {
    this.schema.dropTable('display_message_targets')
    this.schema.dropTable('display_messages')
    this.schema.dropTable('display_images')
    this.schema.dropTable('display_panels')
    this.schema.dropTable('display_pages')
    this.schema.dropTable('displays')
    this.schema.dropTable('display_requests')
    this.schema.raw('drop function check_display_pages()')
    this.schema.alterTable('groups', (table) => table.dropColumn('is_hidden_on_displays'))
    this.schema.alterTable('rooms', (table) => table.dropColumn('is_open_to_pupils'))
  }

  private createDisplays() {
    this.schema.createTable('display_requests', (table) => {
      addIdentity(table)
      table.string('code_hash', 64).notNullable().unique()
      table.string('token_hash', 64).notNullable().unique()
      table.timestamp('expires_at').notNullable().index()
    })
    this.schema.createTable('displays', (table) => {
      addIdentity(table)
      table.string('name', 100).notNullable()
      table.string('place', 100).nullable()
      table.string('kind').notNullable()
      table.uuid('room_id').nullable().references('id').inTable('rooms').index()
      table.string('orientation').notNullable().defaultTo('landscape')
      table.string('theme').notNullable().defaultTo('light')
      table.boolean('is_still').notNullable().defaultTo(false)
      table.boolean('shows_teachers').notNullable().defaultTo(false)
      table.integer('on_from_minute').nullable()
      table.integer('on_until_minute').nullable()
      table.string('token_hash', 64).notNullable().unique()
      table.integer('version').notNullable().defaultTo(1)
      table.timestamp('last_seen_at').nullable()
      table.timestamp('removed_at').nullable()
      table.check("kind in ('hall', 'door')")
      table.check("kind = 'door' or room_id is null")
      table.check("kind = 'hall' or room_id is not null or removed_at is not null")
      table.check("orientation in ('landscape', 'portrait')")
      table.check("theme in ('light', 'dark')")
      table.check('(on_from_minute is null) = (on_until_minute is null)')
      table.check('on_from_minute >= 0 and on_from_minute < on_until_minute')
      table.check('on_until_minute <= 1440')
    })
  }

  private createPages() {
    this.schema.createTable('display_pages', (table) => {
      addIdentity(table)
      table.uuid('display_id').notNullable()
      table.integer('position').notNullable()
      table.string('layout').notNullable()
      table.integer('seconds').notNullable()
      table.string('moment').notNullable()
      table.integer('from_minute').nullable()
      table.integer('until_minute').nullable()
      table.foreign('display_id').references('id').inTable('displays').onDelete('CASCADE')
      table.unique(['display_id', 'position'])
      table.check('position between 1 and 8')
      table.check("layout in ('one', 'two', 'three')")
      table.check('seconds in (10, 15, 20, 30, 60)')
      table.check("moment in ('always', 'morning', 'afternoon', 'range')")
      table.check("(moment = 'range') = (from_minute is not null)")
      table.check('(from_minute is null) = (until_minute is null)')
      table.check('from_minute >= 0 and from_minute < until_minute and until_minute <= 1440')
    })
    this.schema.createTable('display_panels', (table) => {
      addIdentity(table)
      table.uuid('page_id').notNullable()
      table.integer('position').notNullable()
      table.string('kind').notNullable()
      table.jsonb('settings').notNullable()
      table.foreign('page_id').references('id').inTable('display_pages').onDelete('CASCADE')
      table.unique(['page_id', 'position'])
      table.check('position between 1 and 3')
    })
    this.schema.createTable('display_images', (table) => {
      addIdentity(table)
      table.uuid('file_id').notNullable().references('id').inTable('stored_files').unique()
      table.uuid('added_by').notNullable().references('id').inTable('people')
    })
    this.schema.raw(COUNT_PAGES)
    this.schema.raw(`create constraint trigger displays_have_pages after insert on displays
      deferrable initially deferred for each row execute function check_display_pages()`)
    this.schema.raw(`create constraint trigger display_pages_count
      after insert or delete on display_pages
      deferrable initially deferred for each row execute function check_display_pages()`)
  }

  private createMessages() {
    this.schema.createTable('display_messages', (table) => {
      addIdentity(table)
      table.string('title', 100).notNullable()
      table.string('text', 280).notNullable()
      table.string('place').notNullable()
      table.timestamp('starts_at').notNullable()
      table.timestamp('ends_at').nullable().index()
      table.uuid('written_by').notNullable().references('id').inTable('people')
      table.timestamp('stopped_at').nullable()
      table.uuid('stopped_by').nullable().references('id').inTable('people')
      table.check("place in ('header', 'page', 'urgent')")
      table.check("(place = 'urgent') = (ends_at is null)")
      table.check('ends_at > starts_at')
      table.check('(stopped_at is null) = (stopped_by is null)')
    })
    this.schema.createTable('display_message_targets', (table) => {
      table.uuid('message_id').notNullable()
      table.uuid('display_id').notNullable().references('id').inTable('displays').index()
      table.primary(['message_id', 'display_id'])
      table.foreign('message_id').references('id').inTable('display_messages').onDelete('CASCADE')
    })
  }
}
