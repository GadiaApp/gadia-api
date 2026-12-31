import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Transit networks that the displays show. Only the departures of the chosen stations are kept: the
 * file of a large town has millions of them.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('transit_networks', (table) => {
      table.uuid('id').primary()
      table.string('resource_id').notNullable().unique()
      table.string('name').notNullable()
      table.text('timetable_url').notNullable()
      table.text('updates_url').nullable()
      table.text('alerts_url').nullable()
      table.string('zone').nullable()
      table.date('valid_until').nullable()
      table.timestamp('requested_at').notNullable()
      table.timestamp('read_at').nullable()
      table.timestamp('failed_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })

    this.schema.createTable('transit_stations', (table) => {
      table.uuid('id').primary()
      table
        .uuid('network_id')
        .notNullable()
        .references('id')
        .inTable('transit_networks')
        .onDelete('CASCADE')
      table.text('code').notNullable()
      table.text('name').notNullable()
      table.double('latitude').notNullable()
      table.double('longitude').notNullable()
      table.boolean('is_chosen').notNullable().defaultTo(false)
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['network_id', 'code'])
    })

    this.schema.createTable('transit_departures', (table) => {
      table.uuid('id').primary()
      table
        .uuid('station_id')
        .notNullable()
        .references('id')
        .inTable('transit_stations')
        .onDelete('CASCADE')
      table.text('stop_code').notNullable()
      table.text('trip_code').nullable()
      table.text('route_code').notNullable()
      table.text('service_code').notNullable()
      table.integer('sequence').notNullable()
      table.integer('seconds').notNullable()
      table.text('line').notNullable()
      table.text('destination').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.index(['station_id', 'seconds'])
    })

    this.schema.createTable('transit_service_days', (table) => {
      table
        .uuid('network_id')
        .notNullable()
        .references('id')
        .inTable('transit_networks')
        .onDelete('CASCADE')
      table.text('service_code').notNullable()
      table.date('day').notNullable()
      table.primary(['network_id', 'day', 'service_code'])
    })
  }

  async down() {
    this.schema.dropTable('transit_service_days')
    this.schema.dropTable('transit_departures')
    this.schema.dropTable('transit_stations')
    this.schema.dropTable('transit_networks')
  }
}
