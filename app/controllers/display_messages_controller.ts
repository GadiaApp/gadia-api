import type { HttpContext } from '@adonisjs/core/http'
import { listTargets } from '#services/displays/display_manager'
import { listMessages, stopMessage, writeMessage } from '#services/displays/display_messages'
import { changeDisplays } from '#services/displays/logged_change'
import { newMessageValidator } from '#validators/displays'
import { idValidator } from '#validators/id'

const WRITTEN = { action: 'display.write', kind: 'display_message' } as const

export default class DisplayMessagesController {
  async index({ showsNobody }: HttpContext) {
    showsNobody()
    return { displays: await listTargets(), messages: await listMessages() }
  }

  async create(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newMessageValidator)
    return changeDisplays(ctx, WRITTEN, async (trx) => {
      const { id, title } = await writeMessage(values, ctx.signedIn.account.personId, trx)
      return { id, event: 'display_message_written', detail: title, result: { id } }
    })
  }

  async stop(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return changeDisplays(ctx, WRITTEN, async (trx) => {
      const { id, title } = await stopMessage(params.id, ctx.signedIn.account.personId, trx)
      return { id, event: 'display_message_stopped', detail: title, result: null }
    })
  }
}
