import { SubjectSchema } from '#database/schema'

/**
 * What a lesson is about. "isGeneric" is for what takes place without being taught, such as a
 * meeting: nobody is expected to teach it. "isElective" is for what the pupils of the school can
 * choose as an elective. What is chosen once can be taught as several subjects, such as literature
 * and philosophy: they name it in "wholeId", and a group of it has a course for each.
 */
export default class Subject extends SubjectSchema {
  /**
   * Code of the national list, when the school knows it
   */
  declare code: string | null

  /**
   * Number of one of the colours of the design system, from 1 to 14
   */
  declare colour: number
}
