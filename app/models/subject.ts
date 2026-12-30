import { SubjectSchema } from '#database/schema'

/**
 * What a lesson is about. "isGeneric" is for what takes place without being taught, such as a
 * meeting: nobody is expected to teach it.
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
