import { SubjectSchema } from '#database/schema'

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
