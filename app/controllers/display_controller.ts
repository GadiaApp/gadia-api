import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import { ALERT_WAIT, USUAL_WAIT } from '#contracts/displays'
import Display from '#models/display'
import { confirmShown, readDisplayAlert } from '#services/alerts/alert_service'
import { readDisplayToken, writeDisplayToken } from '#services/browser_cookies'
import {
  bareContent,
  digestOf,
  readContent,
  type DisplayContent,
} from '#services/displays/display_content'
import DisplayImages from '#services/displays/display_images'
import { loadPages } from '#services/displays/display_manager'
import { askCode } from '#services/displays/linking'
import { displayReadValidator } from '#validators/displays'

/**
 * An alert never waits for the rest: when the content cannot be read, it shows alone.
 * Without an alert, the error tells the display to keep what it has.
 */
async function readBeside(alert: object | null, display: Display): Promise<DisplayContent> {
  try {
    return await readContent(display, await loadPages(display.id))
  } catch (error) {
    if (!alert) throw error
    logger.error({ err: error }, 'An alert shows without the content of its display')
    return bareContent(display)
  }
}

/**
 * What the displays themselves use: a code, their content, and the pictures.
 */
export default class DisplayController {
  async askCode(ctx: HttpContext) {
    const { code, token, expiresAt } = await askCode(readDisplayToken(ctx), ctx.request.ip())
    writeDisplayToken(ctx, token)
    return { code, expiresAt: expiresAt.toUTC().toISO()!, now: DateTime.now().toUTC().toISO()! }
  }

  /**
   * "known" is the digest of what the display already has: the answer is empty when
   * nothing has changed. "alert" is the one that it really shows. The hour and the
   * next reading are in the headers, which an empty answer has too.
   */
  async show(ctx: HttpContext) {
    const { known, alert: shownAlert } = await ctx.request.validateUsing(displayReadValidator)
    const { display, response } = ctx
    if (shownAlert) await confirmShown(shownAlert, display.id)
    await Display.query().where('id', display.id).update({ lastSeenAt: DateTime.now().toJSDate() })

    const alert = await readDisplayAlert(display.id)
    const content = { ...(await readBeside(alert, display)), alert }
    const digest = digestOf(content)
    response.header('X-Server-Time', DateTime.now().toUTC().toISO()!)
    response.header('X-Next-In', String(alert?.state === 'running' ? ALERT_WAIT : USUAL_WAIT))
    if (known === digest) {
      response.status(204)
      return null
    }
    writeDisplayToken(ctx, readDisplayToken(ctx)!)
    return { digest, ...content }
  }

  /**
   * Its address changes with the picture, which can do nothing by itself
   */
  async showImage({ params, response }: HttpContext) {
    const { type, content } = await new DisplayImages().open(String(params.id))
    response.header('Content-Type', type)
    response.header('Cache-Control', 'public, max-age=31536000, immutable')
    response.header('Content-Security-Policy', "default-src 'none'; sandbox")
    response.stream(content)
  }
}
