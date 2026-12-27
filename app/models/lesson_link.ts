import { manyToMany } from '@adonisjs/lucid/orm'
import type { ManyToMany } from '@adonisjs/lucid/types/relations'
import { LessonLinkSchema } from '#database/schema'
import Lesson from '#models/lesson'

/**
 * - together: at the same time, and moved together when it is required
 * - follow, no_follow: one just after the other, or never
 * - ordered: in this order in the week
 */
export const LINK_KINDS = [
  'together',
  'follow',
  'no_follow',
  'same_day',
  'different_days',
  'ordered',
] as const

export type LinkKind = (typeof LINK_KINDS)[number]

/**
 * What lessons of the same timetable have to respect between them.
 */
export default class LessonLink extends LessonLinkSchema {
  declare kind: LinkKind

  @manyToMany(() => Lesson, {
    pivotTable: 'lesson_link_members',
    pivotColumns: ['rank'],
  })
  declare lessons: ManyToMany<typeof Lesson>
}
