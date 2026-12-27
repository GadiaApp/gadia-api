import { column } from '@adonisjs/lucid/orm'
import { DepartureSchema } from '#database/schema'
import type { GroupKind } from '#models/group'

/**
 * An enrolment as it was before the departure. Without a last day, it went on
 * until the end of its year.
 */
export interface FormerLink {
  id: string
  groupId: string
  kind: GroupKind
  startsOn: string
  endsOn: string | null
}

/**
 * A pupil who leaves the school, or has left it. It disappears when they come
 * back, or when it was a mistake.
 */
export default class Departure extends DepartureSchema {
  /**
   * Only those that the departure ended earlier or deleted
   */
  @column({ prepare: (links: FormerLink[]) => JSON.stringify(links) })
  declare formerLinks: FormerLink[]
}
