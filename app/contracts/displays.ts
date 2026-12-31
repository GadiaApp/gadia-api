export const DISPLAY_KINDS = ['hall', 'door'] as const
export const ORIENTATIONS = ['landscape', 'portrait'] as const

/**
 * Always light or dark, dark between two hours, or while the sun is down
 */
export const THEMES = ['light', 'dark', 'hours', 'sun'] as const

export const LAYOUTS = ['one', 'two', 'three'] as const
export const PAGE_SECONDS = [10, 15, 20, 30, 60] as const
export const PAGE_MOMENTS = ['always', 'morning', 'afternoon', 'range'] as const
export const MESSAGE_PLACES = ['header', 'page', 'urgent'] as const

export type DisplayKind = (typeof DISPLAY_KINDS)[number]
export type Orientation = (typeof ORIENTATIONS)[number]
export type Theme = (typeof THEMES)[number]
export type ShownTheme = 'light' | 'dark'
export type Layout = (typeof LAYOUTS)[number]
export type PageMoment = (typeof PAGE_MOMENTS)[number]
export type MessagePlace = (typeof MESSAGE_PLACES)[number]

export const MOST_PAGES = 8
export const PANELS_OF: Record<Layout, number> = { one: 1, two: 2, three: 3 }

/**
 * Seconds before a display asks again: usually, and during an alert that it shows
 */
export const USUAL_WAIT = 30
export const ALERT_WAIT = 5

/**
 * A display that has not asked for this long is offline
 */
export const OFFLINE_AFTER = { seconds: 95 }

/**
 * An urgent message ends at 20:00 on a display that is never off
 */
export const USUAL_CLOSING = 20 * 60

/**
 * Validity of the code that links a display
 */
export const CODE_LIFETIME = { minutes: 10 }
export const MOST_PENDING_CODES = 500

/**
 * Settings of all the kinds of panel together: each one only has its own
 */
export interface PanelSettings {
  roomIds?: string[]
  stationIds?: string[]
  hours?: number
  showsTeachers?: boolean
  siteId?: string | null
  span?: 'today' | 'week'
  imageId?: string
  alt?: string
  heading?: string | null
  text?: string | null
  until?: string | null
}
