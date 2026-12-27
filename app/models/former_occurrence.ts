import { DateTime } from 'luxon'
import { BaseModel, column } from '@adonisjs/lucid/orm'
import { dayColumn } from '#models/day_column'

/**
 * What the families still see of a lesson that was changed in the evening
 */
export default class FormerOccurrence extends BaseModel {
  @column({ isPrimary: true })
  declare occurrenceId: string

  @column()
  declare schoolYearId: string

  @column()
  declare subjectId: string

  @dayColumn()
  declare plannedOn: string

  @column()
  declare plannedStartMinute: number

  @column()
  declare plannedEndMinute: number

  @dayColumn()
  declare heldOn: string

  @column()
  declare startMinute: number

  @column()
  declare endMinute: number

  @column()
  declare isCancelled: boolean

  @column()
  declare isMoved: boolean

  @column()
  declare hasOwnTeachers: boolean

  @column()
  declare hasOwnRooms: boolean

  @column()
  declare teacherIds: string[]

  @column()
  declare replacedTeacherIds: string[]

  @column()
  declare groupIds: string[]

  @column()
  declare roomIds: string[]

  @column.dateTime()
  declare shownAt: DateTime
}
