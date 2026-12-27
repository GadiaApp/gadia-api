import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { DisplayImageTooLarge } from '#exceptions/display_exceptions'
import Display from '#models/display'
import { readContent } from '#services/displays/display_content'
import DisplayImages from '#services/displays/display_images'
import DisplayManager, { isOnline, loadPages } from '#services/displays/display_manager'
import { linkDisplay } from '#services/displays/linking'
import { changeDisplays } from '#services/displays/logged_change'
import { readPower } from '#services/displays/power'
import SchoolDay from '#services/displays/school_day'
import { byLabel } from '#services/names'
import { readUpload } from '#services/upload'
import {
  displayChangeValidator,
  displayPowerValidator,
  displayPreviewValidator,
  newDisplayValidator,
} from '#validators/displays'
import { idValidator } from '#validators/id'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MANAGED = { action: 'display.manage', kind: 'display' } as const

export default class DisplaysController {
  async index({ showsNobody }: HttpContext) {
    showsNobody()
    const displays = await Display.query().whereNull('removedAt')
    const school = await SchoolDay.read()
    const described = await Promise.all(
      displays.map(async (one) => ({
        id: one.id,
        name: one.name,
        place: one.place,
        kind: one.kind,
        roomId: one.roomId,
        orientation: one.orientation,
        theme: one.theme,
        darkFromMinute: one.darkFromMinute,
        darkUntilMinute: one.darkUntilMinute,
        academy: one.academy,
        isStill: one.isStill,
        showsTeachers: one.showsTeachers,
        onFromMinute: one.onFromMinute,
        onUntilMinute: one.onUntilMinute,
        version: one.version,
        isOnline: isOnline(one),
        power: readPower(one, school),
        lastSeenAt: one.lastSeenAt?.toUTC().toISO() ?? null,
        pages: await loadPages(one.id),
      }))
    )
    return described.sort(byLabel)
  }

  async link(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newDisplayValidator)
    return changeDisplays(ctx, MANAGED, async (trx) => {
      const display = await linkDisplay(values, trx)
      await new DisplayManager(ctx.signedIn.rights, trx).addFirstPage(display)
      const { id, name } = display
      return { id, event: 'display_linked', detail: name, result: { id } }
    })
  }

  async update(ctx: HttpContext) {
    const { params, version, ...values } = await ctx.request.validateUsing(displayChangeValidator)
    return changeDisplays(ctx, MANAGED, async (trx) => {
      const manager = new DisplayManager(ctx.signedIn.rights, trx)
      const { id, name } = await manager.change(params.id, version, values)
      return { id, event: 'display_changed', detail: name, result: null }
    })
  }

  async switch(ctx: HttpContext) {
    const { displayIds, power } = await ctx.request.validateUsing(displayPowerValidator)
    return changeDisplays(ctx, MANAGED, async (trx) => {
      const displays = await new DisplayManager(ctx.signedIn.rights, trx).switch(displayIds, power)
      const names = displays.map(({ name }) => name).join(', ')
      return { id: null, event: 'display_switched', detail: `${power} → ${names}`, result: null }
    })
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return changeDisplays(ctx, MANAGED, async (trx) => {
      const manager = new DisplayManager(ctx.signedIn.rights, trx)
      const { display, emptyAlerts } = await manager.remove(params.id)
      const { id, name } = display
      return { id, event: 'display_removed', detail: name, result: { emptyAlerts } }
    })
  }

  /**
   * Fills pages that are not saved yet, as the display would show them. Somebody
   * who cannot turn on the absent teachers does not read them here either.
   */
  async preview({ request, signedIn, showsNobody }: HttpContext) {
    const { params, ...values } = await request.validateUsing(displayPreviewValidator)
    showsNobody()
    const { display, pages } = await db.transaction(async (trx) => {
      const manager = new DisplayManager(signedIn.rights, trx)
      const found = await manager.open(params.id)
      const checked = await manager.checkAll(found, values)
      const isHidden = (kind: string) => kind === 'absent_teachers' && !manager.decidesAbsences
      return {
        display: found,
        pages: checked.map((page) => ({
          ...page,
          panels: page.panels.filter(({ kind }) => !isHidden(kind)),
        })),
      }
    })
    const { id, name, kind, forcedPower, forcedDay } = display
    const drawn = { ...values, id, name, kind, forcedPower, forcedDay }
    return readContent(drawn, pages, { isPreview: true })
  }

  async addImage(ctx: HttpContext) {
    const { content } = await readUpload(ctx, 'image', MAX_IMAGE_BYTES, DisplayImageTooLarge)
    return changeDisplays(ctx, MANAGED, async (trx) => {
      const { personId } = ctx.signedIn.account
      const { id } = await new DisplayImages().add(content, personId, trx)
      return { id, event: 'display_changed', detail: 'image', result: { id } }
    })
  }
}
