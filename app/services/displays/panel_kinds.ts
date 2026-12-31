import logger from '@adonisjs/core/services/logger'
import type { PanelSettings } from '#contracts/displays'
import { DisplayContentRefused } from '#exceptions/display_exceptions'
import type { PanelContext } from '#services/displays/panel'
import absentTeachers from '#services/displays/panels/absent_teachers'
import dayChanges from '#services/displays/panels/day_changes'
import departures from '#services/displays/panels/departures'
import freeRooms from '#services/displays/panels/free_rooms'
import image from '#services/displays/panels/image'
import messages from '#services/displays/panels/messages'
import nextDates from '#services/displays/panels/next_dates'
import openSubstitutions from '#services/displays/panels/open_substitutions'
import roomLessons from '#services/displays/panels/room_lessons'
import weather from '#services/displays/panels/weather'

const PANELS = {
  room_lessons: roomLessons,
  day_changes: dayChanges,
  free_rooms: freeRooms,
  absent_teachers: absentTeachers,
  messages,
  next_dates: nextDates,
  open_substitutions: openSubstitutions,
  departures,
  weather,
  image,
}

export type PanelKindName = keyof typeof PANELS
export const PANEL_KINDS = Object.keys(PANELS) as PanelKindName[]

type Content = { [Kind in PanelKindName]: Awaited<ReturnType<(typeof PANELS)[Kind]['read']>> }
export type PanelContent = Content[PanelKindName] | { kind: 'broken' }

const kindOf = (kind: string) => (PANELS as Record<string, any>)[kind]

/**
 * Returns the settings of this kind only, or refuses them.
 */
export async function checkSettings(kind: PanelKindName, values: unknown): Promise<PanelSettings> {
  try {
    return { ...(await kindOf(kind).check(values)) }
  } catch {
    throw new DisplayContentRefused()
  }
}

/**
 * The content of a panel that has nothing to show
 */
export const emptyPanel = ({ kind }: { kind: string }): PanelContent =>
  kindOf(kind)?.empty ?? { kind: 'broken' }

/**
 * Fills a panel. One that cannot be read is empty: the others still show.
 */
export async function fillPanel(
  { kind, settings }: { kind: string; settings: unknown },
  context: PanelContext
): Promise<{ content: PanelContent; isEmpty: boolean }> {
  try {
    const panel = kindOf(kind)
    const content = await panel.read(await panel.check(settings), context)
    return { content, isEmpty: panel.isEmpty(content) }
  } catch (error) {
    logger.error({ err: error, kind }, 'A panel of a display cannot be filled')
    return { content: { kind: 'broken' }, isEmpty: true }
  }
}
