import { column } from '@adonisjs/lucid/orm'
import { dayColumn } from '#models/day_column'
import type { GroupKind } from '#models/group'
import UuidModel from '#models/uuid_model'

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
export default class Departure extends UuidModel {
  @column()
  declare pupilId: string

  @dayColumn()
  declare lastDay: string

  /**
   * Only those that the departure ended earlier or deleted
   */
  @column({ prepare: (links: FormerLink[]) => JSON.stringify(links) })
  declare formerLinks: FormerLink[]
}
