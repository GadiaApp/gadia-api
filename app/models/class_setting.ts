import { column } from '@adonisjs/lucid/orm'
import type { ClassSettingContent } from '#contracts/class_plan'
import { ClassSettingSchema } from '#database/schema'

/**
 * How the school wants the classes of a level. A class or a subject can have gone since.
 */
export default class ClassSetting extends ClassSettingSchema {
  @column({ prepare: (value: ClassSettingContent) => JSON.stringify(value) })
  declare content: ClassSettingContent
}
