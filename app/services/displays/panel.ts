import type { DateTime } from 'luxon'
import type SchoolDay from '#services/displays/school_day'
import type { ShownMessage } from '#services/displays/shown_messages'

/**
 * What a panel can read to fill itself
 */
export interface PanelContext {
  now: DateTime
  school: SchoolDay
  messages: ShownMessage[]
}

/**
 * A kind of panel: how to check its settings, what it shows, and when it has
 * nothing to show. Its content never holds the name of a pupil.
 */
export interface PanelKind<Settings, Content> {
  check: (settings: unknown) => Promise<Settings>
  read: (settings: Settings, context: PanelContext) => Promise<Content>
  isEmpty: (content: Content) => boolean

  /**
   * What it shows out of the hours of its page
   */
  empty: Content
}

export const definePanel = <Settings, Content>(panel: PanelKind<Settings, Content>) => panel
