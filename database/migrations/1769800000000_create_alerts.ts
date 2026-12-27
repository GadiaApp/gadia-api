import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
}

/**
 * Security alerts. A started alert keeps a copy of its texts: changing a model
 * never changes it.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('alert_models', (table) => {
      addIdentity(table)
      table.string('kind').notNullable()
      table.string('name', 100).notNullable()
      table.string('heading', 120).notNullable()
      table.string('text', 200).nullable()
      table.string('icon', 50).notNullable()
      table.string('color').notNullable()
      table.integer('minutes').nullable()
      table.integer('version').notNullable().defaultTo(1)
      table.check(
        "kind in ('evacuate', 'shelter', 'intrusion', 'drill', 'over', 'custom')",
        [],
        'alert_models_kind'
      )
      table.check("color in ('red', 'blue', 'black', 'purple', 'green')")
      table.check("(color = 'green') = (kind = 'over')")
      table.check("(kind = 'over') = (minutes is not null)")
      table.check('minutes between 1 and 60')
    })
    this.schema.raw(
      "create unique index alert_models_one_of_each on alert_models (kind) where kind <> 'custom'"
    )
    this.schema.createTable('alert_model_displays', (table) => {
      table.uuid('model_id').notNullable()
      table.uuid('display_id').notNullable().references('id').inTable('displays').index()
      table.primary(['model_id', 'display_id'])
      table.foreign('model_id').references('id').inTable('alert_models').onDelete('CASCADE')
    })
    this.createAlerts()
  }

  async down() {
    this.schema.dropTable('alert_deliveries')
    this.schema.dropTable('alerts')
    this.schema.dropTable('alert_model_displays')
    this.schema.dropTable('alert_models')
  }

  private createAlerts() {
    this.schema.createTable('alerts', (table) => {
      addIdentity(table)
      table.string('kind').notNullable()
      table.string('name', 100).notNullable()
      table.string('heading', 120).notNullable()
      table.string('text', 200).nullable()
      table.string('icon', 50).notNullable()
      table.string('color').notNullable()
      table.string('over_heading', 120).notNullable()
      table.string('over_text', 200).nullable()
      table.string('over_icon', 50).notNullable()
      table.integer('over_minutes').notNullable()
      table.uuid('started_by').notNullable().references('id').inTable('people')
      table.timestamp('started_at').notNullable().index()
      table.uuid('ended_by').nullable().references('id').inTable('people')
      table.timestamp('ended_at').nullable()
      table.check('(ended_at is null) = (ended_by is null)')
    })
    this.schema.raw(
      'create unique index alerts_one_at_a_time on alerts ((true)) where ended_at is null'
    )
    this.schema.createTable('alert_deliveries', (table) => {
      table.uuid('alert_id').notNullable()
      table.uuid('display_id').notNullable().references('id').inTable('displays').index()
      table.timestamp('shown_at').nullable()
      table.primary(['alert_id', 'display_id'])
      table.foreign('alert_id').references('id').inTable('alerts').onDelete('CASCADE')
    })
  }
}
