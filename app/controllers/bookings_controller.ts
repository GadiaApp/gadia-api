import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { Grant } from '#contracts/rights'
import Bookings, { listBookings, listFree } from '#services/bookings/bookings'
import { changeStructure } from '#services/structure_change'
import {
  bookingDecisionValidator,
  bookingListValidator,
  freeThingsValidator,
  newBookingValidator,
} from '#validators/bookings'
import { idValidator } from '#validators/id'

/**
 * Changes a booking, with the rights that were really used in the log.
 */
function change<Result extends { id: string }>(
  ctx: HttpContext,
  id: string | undefined,
  write: (bookings: Bookings) => Promise<Result>
) {
  let used: Iterable<Grant> = []
  return changeStructure(
    ctx,
    (trx) => {
      const bookings = new Bookings(ctx.signedIn.rights, trx)
      used = bookings.grants
      return write(bookings)
    },
    undefined,
    { action: 'room.book', kind: 'booking', id, grants: () => used }
  )
}

/**
 * Rooms that are closed, and rooms or equipment that somebody books
 */
export default class BookingsController {
  async index({ request, signedIn, showsNobody }: HttpContext) {
    const days = await request.validateUsing(bookingListValidator)
    showsNobody()
    return listBookings(days, signedIn.rights)
  }

  async free({ request, showsNobody }: HttpContext) {
    const moment = await request.validateUsing(freeThingsValidator)
    showsNobody()
    return listFree(moment, db.connection())
  }

  async create(ctx: HttpContext) {
    const { roomId, equipmentId, title, kind, ...period } =
      await ctx.request.validateUsing(newBookingValidator)
    const thing = roomId ? { roomId } : { equipmentId: equipmentId! }
    const { id, state } = await change(ctx, undefined, (bookings) =>
      bookings.ask(thing, period, title, kind)
    )
    return { id, state }
  }

  async decide(ctx: HttpContext) {
    const { params, version, isAccepted } =
      await ctx.request.validateUsing(bookingDecisionValidator)
    await change(ctx, params.id, (bookings) => bookings.decide(params.id, version, isAccepted))
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await change(ctx, params.id, (bookings) => bookings.remove(params.id))
    return null
  }
}
