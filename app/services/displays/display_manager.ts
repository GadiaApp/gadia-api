import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import type { Academy } from '#contracts/academies'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  OFFLINE_AFTER,
  PANELS_OF,
  type Orientation,
  type PanelSettings,
  type Theme,
} from '#contracts/displays'
import {
  AbsencesRefused,
  DisplayContentRefused,
  DisplayNotFound,
} from '#exceptions/display_exceptions'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import Display from '#models/display'
import DisplayImage from '#models/display_image'
import DisplayPage from '#models/display_page'
import DisplayPanel from '#models/display_panel'
import { schoolTime } from '#services/calendar'
import type { DraftPage } from '#services/displays/display_content'
import { checkSettings, type PanelKindName } from '#services/displays/panel_kinds'
import { readPower } from '#services/displays/power'
import SchoolDay from '#services/displays/school_day'
import { isThemeComplete } from '#services/displays/theme'
import { byLabel } from '#services/names'
import { leaveAlerts } from '#services/alerts/alert_displays'
import type { Rights } from '#services/rights_service'

type GivenPage = Omit<DraftPage, 'id' | 'panels'> & {
  id?: string
  panels: { kind: PanelKindName; settings: PanelSettings }[]
}

export interface DisplayValues {
  place: string | null
  roomId: string | null
  orientation: Orientation
  theme: Theme
  darkFromMinute: number | null
  darkUntilMinute: number | null
  academy: Academy | null
  isStill: boolean
  showsTeachers: boolean
  onFromMinute: number | null
  onUntilMinute: number | null
  pages: GivenPage[]
}

/**
 * Days of absences that the pages show: none, today, or the whole week
 */
function absenceDays(pages: { panels: { kind: string; settings: PanelSettings }[] }[]) {
  const spans = pages
    .flatMap(({ panels }) => panels)
    .filter(({ kind }) => kind === 'absent_teachers')
    .map(({ settings }) => (settings.span === 'week' ? 7 : 1))
  return Math.max(0, ...spans)
}

export const isOnline = ({ lastSeenAt }: Pick<Display, 'lastSeenAt'>) =>
  lastSeenAt !== null && lastSeenAt > DateTime.now().minus(OFFLINE_AFTER)

const isRange = (from: number | null, until: number | null) =>
  (from === null && until === null) || (from !== null && until !== null && from < until)

export async function loadPages(displayId: string, client?: QueryClientContract) {
  const pages = await DisplayPage.query({ client })
    .where({ displayId })
    .orderBy('position')
    .preload('panels', (panels) => panels.orderBy('position'))
  return pages.map(({ id, layout, seconds, moment, fromMinute, untilMinute, panels }) => ({
    id,
    layout,
    seconds,
    moment,
    fromMinute,
    untilMinute,
    panels: panels.map((panel) => ({ id: panel.id, kind: panel.kind, settings: panel.settings })),
  }))
}

/**
 * What everybody who writes to the displays needs to choose some of them
 */
export async function listTargets(client?: QueryClientContract) {
  const displays = await Display.query({ client }).whereNull('removedAt')
  const school = await SchoolDay.read()
  return displays
    .map((one) => ({
      id: one.id,
      name: one.name,
      place: one.place,
      kind: one.kind,
      orientation: one.orientation,
      isOnline: isOnline(one),
      isOff: readPower(one, school).isOff,
      lastSeenAt: one.lastSeenAt?.toUTC().toISO() ?? null,
    }))
    .sort(byLabel)
}

/**
 * Checks and writes what the displays show.
 */
export default class DisplayManager {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  /**
   * Every visitor reads the names of the absent teachers: only the management
   * itself turns them on, never a lent right. Somebody else can still change the
   * rest of the display.
   */
  get decidesAbsences() {
    return this.rights
      .of('display.manage')
      .some(({ role, lentBy }) => role === 'management' && lentBy === null)
  }

  async open(id: string) {
    const display = await Display.query({ client: this.trx })
      .where({ id })
      .whereNull('removedAt')
      .forUpdate()
      .first()
    if (!display) throw new DisplayNotFound()
    return display
  }

  /**
   * The row stays for the logs and the messages. Its token stops working at once,
   * and a door lets its room go. A display never leaves during its own alert.
   */
  async remove(id: string) {
    const display = await this.open(id)
    const { emptyAlerts } = await leaveAlerts(id, this.trx)
    await display.merge({ removedAt: DateTime.now(), roomId: null }).save()
    return { display, emptyAlerts }
  }

  /**
   * Turns displays on or off until midnight, or gives them back to their hours.
   */
  async switch(ids: string[], power: 'on' | 'off' | 'auto') {
    const isAuto = power === 'auto'
    const displays = []
    for (const id of ids.toSorted()) {
      const display = await this.open(id)
      display.merge({
        forcedPower: isAuto ? null : power,
        forcedDay: isAuto ? null : schoolTime().day,
      })
      displays.push(await display.save())
    }
    return displays.sort(byLabel)
  }

  /**
   * A display that was just linked shows the messages, until somebody chooses.
   */
  async addFirstPage({ id, kind }: Display) {
    if (kind === 'door') return
    const [page] = await this.check(null, [
      {
        layout: 'one',
        seconds: 15,
        moment: 'always',
        fromMinute: null,
        untilMinute: null,
        panels: [{ kind: 'messages', settings: {} }],
      },
    ])
    await this.write(id, [page])
  }

  async change(id: string, version: number, { name, ...values }: DisplayValues & { name: string }) {
    const display = await this.open(id)
    if (display.version !== version) throw new ChangedMeanwhile()
    const { pages, ...own } = values
    const checked = await this.checkAll(display, values)
    await display.merge({ name, ...own, version: version + 1 }).save()
    await DisplayPage.query({ client: this.trx }).where({ displayId: id }).delete()
    await this.write(id, checked)
    return display
  }

  /**
   * Checks what a display would show, saved or not.
   */
  async checkAll(display: Display, values: DisplayValues) {
    const isDoor = display.kind === 'door'
    const isRight =
      isDoor === (values.roomId !== null) &&
      isDoor === (values.pages.length === 0) &&
      isRange(values.onFromMinute, values.onUntilMinute) &&
      isThemeComplete(values)
    if (!isRight) throw new DisplayContentRefused()
    return this.check(display.id, values.pages)
  }

  /**
   * A page keeps its identifier: a display does not start again when another page
   * changes.
   */
  private async check(displayId: string | null, pages: GivenPage[]): Promise<DraftPage[]> {
    const former = displayId ? await loadPages(displayId, this.trx) : []
    if (absenceDays(pages) > absenceDays(former) && !this.decidesAbsences)
      throw new AbsencesRefused()
    const known = new Set(former.map(({ id }) => id))
    const checked: DraftPage[] = []
    for (const page of pages) {
      const isWhole = page.panels.length === PANELS_OF[page.layout]
      const hasHours = isRange(page.fromMinute, page.untilMinute)
      const isTimed = (page.moment === 'range') === (page.fromMinute !== null)
      if (!isWhole || !hasHours || !isTimed || (page.id && !known.has(page.id)))
        throw new DisplayContentRefused()
      const panels = []
      for (const { kind, settings } of page.panels)
        panels.push({ id: randomUUID(), kind, settings: await checkSettings(kind, settings) })
      checked.push({ ...page, id: page.id ?? randomUUID(), panels })
    }
    await this.checkImages(checked)
    return checked
  }

  private async checkImages(pages: DraftPage[]) {
    const ids = pages
      .flatMap(({ panels }) => panels)
      .filter(({ kind }) => kind === 'image')
      .map(({ settings }) => settings.imageId!)
    const known = await DisplayImage.query({ client: this.trx }).whereIn('id', ids)
    if (known.length < new Set(ids).size) throw new DisplayContentRefused()
  }

  private async write(displayId: string, pages: DraftPage[]) {
    for (const [index, { panels, ...page }] of pages.entries()) {
      await DisplayPage.create({ ...page, displayId, position: index + 1 }, { client: this.trx })
      const rows = panels.map(({ id, kind, settings }, place) => ({
        id,
        pageId: page.id,
        position: place + 1,
        kind,
        settings,
      }))
      await DisplayPanel.createMany(rows, { client: this.trx })
    }
  }
}
