import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { SendingOutcome } from '#contracts/attendance'
import type { Grant } from '#contracts/rights'
import { OtherPerson } from '#exceptions/attendance_exceptions'
import { LessonNotFound } from '#exceptions/day_exceptions'
import {
  listCorrections,
  listLessonsToCall,
  readRollCall,
} from '#services/roll_calls/roll_call_reader'
import RollCallWriter from '#services/roll_calls/roll_call_writer'
import { changeStructure } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { pupilNoteValidator, rollCallValidator } from '#validators/roll_calls'

/**
 * Shows a part of a roll call with its line in the log, or refuses it.
 */
function show<Content>(
  { accessed }: HttpContext,
  id: string,
  found: { grants: Grant[]; content: Content } | null
): Content {
  accessed({ kind: 'lesson', id }, found?.grants ?? [])
  if (!found) throw new LessonNotFound()
  return found.content
}

async function write(
  ctx: HttpContext,
  id: string,
  decide: (writer: RollCallWriter) => Promise<SendingOutcome>
): Promise<SendingOutcome> {
  let used: Grant[] = []
  const { kept, ignored } = await changeStructure(
    ctx,
    async (trx) => {
      const writer = new RollCallWriter(ctx.signedIn.rights, trx)
      const outcome = await decide(writer)
      used = writer.grants
      return { id, ...outcome }
    },
    undefined,
    { action: 'attendance.call', kind: 'lesson', id, grants: () => used }
  )
  return { kept, ignored }
}

/**
 * Who is there in each lesson
 */
export default class RollCallsController {
  async today({ signedIn, showsNobody }: HttpContext) {
    showsNobody()
    return listLessonsToCall(signedIn.rights, db.connection())
  }

  async show(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return show(ctx, params.id, await readRollCall(params.id, ctx.signedIn.rights, db.connection()))
  }

  /**
   * "login" tells who made the list: a device can have changed hands before it is sent
   */
  async finish(ctx: HttpContext) {
    const { params, pupils, login, ...sending } = await ctx.request.validateUsing(rollCallValidator)
    if (login && login !== ctx.signedIn.account.login) throw new OtherPerson()
    return write(ctx, params.id, (writer) => writer.finish(params.id, sending, pupils))
  }

  async note(ctx: HttpContext) {
    const { params, id, deviceTime, ...noted } = await ctx.request.validateUsing(pupilNoteValidator)
    const entry = { pupilId: params.pupilId, ...noted }
    return write(ctx, params.id, (writer) => writer.note(params.id, { id, deviceTime }, entry))
  }

  async changes(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return show(
      ctx,
      params.id,
      await listCorrections(params.id, ctx.signedIn.rights, db.connection())
    )
  }
}
