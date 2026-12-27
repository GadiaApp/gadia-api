import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { SecurityEventKind } from '#contracts/logs'
import CalendarAddresses, { readCalendar, tokenOf } from '#services/calendars/calendar_addresses'
import { readSource } from '#services/request_source'
import SecurityLog from '#services/security_log'
import { calendarValidator } from '#validators/calendars'
import { idValidator } from '#validators/id'

const describeLog = (ctx: HttpContext, kind: SecurityEventKind) => {
  const { personId } = ctx.signedIn.account
  return { kind, personId, actorId: personId, source: readSource(ctx) }
}

/**
 * Timetables read by the calendar of a phone or of a computer
 */
export default class CalendarsController {
  async index({ signedIn }: HttpContext) {
    const addresses = await new CalendarAddresses(signedIn.account.id).list()
    return addresses.map(({ id, kind, personId, createdAt, lastReadAt }) => ({
      id,
      kind,
      personId,
      createdAt: createdAt.toUTC().toISO()!,
      lastReadAt: lastReadAt?.toUTC().toISO() ?? null,
    }))
  }

  /**
   * The address is only shown here
   */
  async open(ctx: HttpContext) {
    const target = await ctx.request.validateUsing(calendarValidator)
    const { account, rights } = ctx.signedIn
    const token = await db.transaction(async (trx) => {
      const opened = await new CalendarAddresses(account.id).open(rights, target, trx)
      await new SecurityLog().record(describeLog(ctx, 'calendar_opened'), trx)
      return opened
    })
    return { path: `/api/calendars/${token}.ics` }
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await db.transaction(async (trx) => {
      await new CalendarAddresses(ctx.signedIn.account.id).remove(params.id, trx)
      await new SecurityLog().record(describeLog(ctx, 'calendar_removed'), trx)
    })
    return null
  }

  /**
   * A calendar cannot sign in: the address itself is the secret
   */
  async show({ params, response }: HttpContext) {
    const calendar = await readCalendar(tokenOf(String(params.token)))
    response.header('Content-Type', 'text/calendar; charset=utf-8')
    response.header('Content-Disposition', 'attachment; filename="gadia.ics"')
    response.header('Cache-Control', 'private, no-store')
    response.send(calendar)
  }
}
