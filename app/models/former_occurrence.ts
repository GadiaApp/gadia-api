import { FormerOccurrenceSchema } from '#database/schema'

/**
 * What the families still see of a lesson that was changed in the evening
 */
export default class FormerOccurrence extends FormerOccurrenceSchema {
  declare teacherIds: string[]

  declare replacedTeacherIds: string[]

  declare groupIds: string[]

  declare roomIds: string[]
}
