import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A person comes in with a password, or from a provider that their account is linked to.
 * The link is in another table: only a trigger sees both, once the whole change is done.
 */
const CHECK_WAYS_IN = `
  create or replace function check_ways_in() returns trigger language plpgsql as $$
  declare
    checked uuid;
  begin
    if tg_table_name = 'accounts' then checked := new.id;
    else checked := old.account_id;
    end if;
    if exists (
      select from accounts where id = checked and status = 'active' and password_hash is null
        and not exists (select from external_identities where account_id = checked)
    ) then
      raise exception 'An active account needs a password or a link'
        using errcode = '23514', constraint = 'accounts_have_a_way_in';
    end if;
    return null;
  end $$`

/**
 * Only found when this migration was undone, then run again
 */
const REOPEN_LINKED = `
  update accounts set status = 'active'
  where status = 'pending' and password_hash is null
    and exists (select from external_identities where account_id = accounts.id)`

export default class extends BaseSchema {
  async up() {
    this.schema.raw('alter table accounts drop constraint accounts_check')
    this.schema.raw(REOPEN_LINKED)
    this.schema.raw(CHECK_WAYS_IN)
    this.schema.raw(`create constraint trigger accounts_have_a_way_in
      after insert or update on accounts
      deferrable initially deferred for each row execute function check_ways_in()`)
    this.schema.raw(`create constraint trigger accounts_have_a_way_in
      after delete or update on external_identities
      deferrable initially deferred for each row execute function check_ways_in()`)

    this.schema.alterTable('known_devices', (table) => {
      table.boolean('is_personal').nullable()
    })

    this.schema.createTable('logout_receipts', (table) => {
      table.uuid('provider_id').notNullable()
      table
        .foreign('provider_id')
        .references('id')
        .inTable('identity_providers')
        .onDelete('CASCADE')
      table.string('notice_hash', 64).notNullable()
      table.timestamp('expires_at').notNullable().index()
      table.primary(['provider_id', 'notice_hash'])
    })

    this.schema.alterTable('school_settings', (table) => {
      table.string('contact_phone', 30).nullable()
      table.string('contact_hours', 200).nullable()
    })
  }

  /**
   * The former code needs a password: those who have none will get a new sheet.
   */
  async down() {
    this.schema.alterTable('school_settings', (table) => {
      table.dropColumn('contact_hours')
      table.dropColumn('contact_phone')
    })
    this.schema.dropTable('logout_receipts')
    this.schema.alterTable('known_devices', (table) => {
      table.dropColumn('is_personal')
    })
    this.schema.raw('drop trigger accounts_have_a_way_in on external_identities')
    this.schema.raw('drop trigger accounts_have_a_way_in on accounts')
    this.schema.raw('drop function check_ways_in()')
    this.schema.raw(
      "update accounts set status = 'pending' where status = 'active' and password_hash is null"
    )
    this.schema.raw(
      `alter table accounts add constraint accounts_check
       check (status <> 'active' or password_hash is not null)`
    )
  }
}
