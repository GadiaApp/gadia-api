import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Town whose weather the displays show: all of it, or nothing
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('school_settings', (table) => {
      table.string('weather_town').nullable()
      table.double('weather_latitude').nullable()
      table.double('weather_longitude').nullable()
    })
    this.schema.raw(`alter table school_settings add constraint school_settings_whole_weather_town
      check (num_nulls(weather_town, weather_latitude, weather_longitude) in (0, 3))`)
  }

  async down() {
    this.schema.raw(
      'alter table school_settings drop constraint school_settings_whole_weather_town'
    )
    this.schema.alterTable('school_settings', (table) => {
      table.dropColumns('weather_town', 'weather_latitude', 'weather_longitude')
    })
  }
}
