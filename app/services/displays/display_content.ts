import { createHash } from 'node:crypto'
import { DateTime } from 'luxon'
import type { Layout, PageMoment, PanelSettings } from '#contracts/displays'
import type Display from '#models/display'
import { readDoor } from '#services/displays/door'
import { emptyPanel, fillPanel, type PanelContent } from '#services/displays/panel_kinds'
import { readPower } from '#services/displays/power'
import SchoolDay from '#services/displays/school_day'
import { listShownMessages } from '#services/displays/shown_messages'
import { themeNow } from '#services/displays/theme'
import SchoolIdentity from '#services/school_identity'
import env from '#start/env'

const NOON = 12 * 60

/**
 * A page, saved or not yet
 */
export interface DraftPage {
  id: string
  layout: Layout
  seconds: number
  moment: PageMoment
  fromMinute: number | null
  untilMinute: number | null
  panels: { id: string; kind: string; settings: PanelSettings }[]
}

type Drawn = Pick<
  Display,
  | 'id'
  | 'name'
  | 'place'
  | 'kind'
  | 'roomId'
  | 'orientation'
  | 'theme'
  | 'darkFromMinute'
  | 'darkUntilMinute'
  | 'academy'
  | 'isStill'
  | 'showsTeachers'
  | 'onFromMinute'
  | 'onUntilMinute'
  | 'forcedPower'
  | 'forcedDay'
>

interface FilledPage {
  id: string
  layout: Layout
  seconds: number
  panels: ({ id: string } & PanelContent)[]
}

function isInMoment({ moment, fromMinute, untilMinute }: DraftPage, minute: number) {
  if (moment === 'morning') return minute < NOON
  if (moment === 'afternoon') return minute >= NOON
  if (moment === 'range') return fromMinute! <= minute && minute < untilMinute!
  return true
}

const emptyPage = ({ id, layout, seconds, panels }: DraftPage): FilledPage => ({
  id,
  layout,
  seconds,
  panels: panels.map((panel) => ({ id: panel.id, ...emptyPanel(panel) })),
})

async function readSchool() {
  const { name, logoId } = await new SchoolIdentity().read()
  return { name, logo: logoId && `/api/school/logo/${logoId}` }
}

/**
 * Everything that a display shows now. A page without anything to show, or out of
 * its hours, is left out. When there is none left, the first one says that it is
 * empty: a black display looks broken. A preview keeps them all.
 */
export async function readContent(
  display: Drawn,
  pages: DraftPage[],
  { isPreview = false }: { isPreview?: boolean } = {}
) {
  const now = DateTime.now()
  const school = await SchoolDay.read()
  const isDark = !isPreview && readPower(display, school).isOff
  const messages = await listShownMessages(display, now)
  const isDoor = display.kind === 'door'

  const filled: { page: FilledPage; isShown: boolean }[] = []
  for (const page of isDark ? [] : pages) {
    const context = { now, school, messages }
    const contents = await Promise.all(page.panels.map((panel) => fillPanel(panel, context)))
    filled.push({
      page: {
        id: page.id,
        layout: page.layout,
        seconds: page.seconds,
        panels: contents.map(({ content }, index) => ({ id: page.panels[index].id, ...content })),
      },
      isShown:
        isPreview || (isInMoment(page, school.minute) && contents.some(({ isEmpty }) => !isEmpty)),
    })
  }
  const shown = filled.filter((one) => one.isShown)
  const inPlace = (place: string) => messages.filter((one) => one.place === place)
  const urgent = inPlace('urgent').at(-1)
  return {
    zone: env.get('TZ'),
    release: env.get('APP_VERSION', 'dev'),
    school: await readSchool(),
    display: {
      name: display.name,
      place: display.place,
      kind: display.kind,
      orientation: display.orientation,
      theme: themeNow(display, now, school.minute),
      isStill: display.isStill,
    },
    isOff: isDark,
    weekKind: school.weekKind,
    moment: school.moment,
    pages:
      shown.length > 0 || isDark ? shown.map(({ page }) => page) : pages.slice(0, 1).map(emptyPage),
    door: isDoor && !isDark ? await readDoor(display.roomId!, display.showsTeachers, school) : null,
    messages: {
      header: isDark || isDoor ? [] : inPlace('header'),
      page: isDark || isDoor ? [] : inPlace('page'),
      urgent: isDark ? null : (urgent ?? null),
    },
  }
}

export type DisplayContent = Awaited<ReturnType<typeof readContent>>

/**
 * What a display gets with an alert when the rest cannot be read: nothing but itself. It
 * only uses what is already known of the display, so that it cannot fail in its turn.
 */
export function bareContent(display: Drawn): DisplayContent {
  const { name, place, kind, orientation, isStill } = display
  return {
    zone: env.get('TZ'),
    release: env.get('APP_VERSION', 'dev'),
    school: { name: null, logo: null },
    display: { name, place, kind, orientation, theme: 'dark', isStill },
    isOff: false,
    weekKind: null,
    moment: null,
    pages: [],
    door: null,
    messages: { header: [], page: [], urgent: null },
  }
}

/**
 * Tells one content from another, so that nothing is sent twice
 */
export const digestOf = (content: object) =>
  createHash('sha256').update(JSON.stringify(content)).digest('hex')
