import { DateTime } from 'luxon'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { BookingClash, BookingNotFound, BookingTooLong } from '#exceptions/day_exceptions'
import { ChangedMeanwhile, ReferenceNotFound } from '#exceptions/structure_exceptions'
import Booking, { type BookingKind } from '#models/booking'
import Equipment from '#models/equipment'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import { schoolTime } from '#services/calendar'
import { checkPeriod, covers, crosses, type Period } from '#services/day_changes/period'
import { grantsOver, usedGrants } from '#services/day_changes/reach'
import DaySnapshot from '#services/day_changes/snapshot'
import { byLabel, describeName } from '#services/names'
import type { Rights } from '#services/rights_service'
import { lockRow } from '#services/structure_change'

export type BookedThing = { roomId: string } | { equipmentId: string }

/**
 * A room has no level: only those who follow the whole school close one, or decide who has it.
 */
const deciding = (rights: Rights) => usedGrants(grantsOver(rights, []))

const isOver = ({ endsOn, endMinute }: Period) => {
  const { day, minute } = schoolTime()
  return endsOn < day || (endsOn === day && endMinute <= minute)
}

const periodOf = ({ startsOn, startMinute, endsOn, endMinute }: Period) => ({
  startsOn,
  startMinute,
  endsOn,
  endMinute,
})

function describe(one: Booking, rights: Rights, decides: boolean) {
  const isOwn = one.askedBy === rights.personId
  return {
    id: one.id,
    version: one.version,
    kind: one.kind,
    state: one.state,
    title: one.title,
    room: one.room ? { id: one.room.id, name: one.room.name } : null,
    equipment: one.equipment ? { id: one.equipment.id, name: one.equipment.name } : null,
    author: describeName(one.author),
    ...periodOf(one),
    isOwn,
    canDecide: decides && one.state === 'asked' && !isOver(one),
    canRemove: (decides || isOwn) && !isOver(one),
  }
}

/**
 * Lists the bookings of a period. What was asked or refused is only for its author and for those
 * who decide.
 */
export async function listBookings({ from, to }: { from: string; to: string }, rights: Rights) {
  const decides = deciding(rights).length > 0
  const query = Booking.query()
    .where('startsOn', '<=', to)
    .where('endsOn', '>=', from)
    .preload('room')
    .preload('equipment')
    .preload('author')
    .orderBy('startsOn')
    .orderBy('startMinute')
    .orderBy('id')
  if (!decides)
    query.where((shown) => shown.where('state', 'accepted').orWhere('askedBy', rights.personId))
  const bookings = await query
  return { canClose: decides, bookings: bookings.map((one) => describe(one, rights, decides)) }
}

/**
 * Lists the rooms and the equipment that nobody has during a part of a day.
 */
export async function listFree(
  { day, startMinute, endMinute }: { day: string; startMinute: number; endMinute: number },
  client: QueryClientContract
) {
  const period = { startsOn: day, startMinute, endsOn: day, endMinute }
  const known = await Booking.query({ client })
    .where('state', 'accepted')
    .where('startsOn', '<=', day)
    .where('endsOn', '>=', day)
  const booked = new Set(
    known.filter((one) => crosses(one, period)).flatMap((one) => one.roomId ?? one.equipmentId!)
  )
  const taken = await findTakenRooms(period, client)
  const rooms = await Room.query({ client }).where('isActive', true)
  const equipment = await Equipment.query({ client }).where('isActive', true)
  return {
    rooms: rooms
      .filter(({ id }) => !booked.has(id) && !taken(id))
      .map(({ id, name, capacity }) => ({ id, name, capacity }))
      .sort(byLabel),
    equipment: equipment
      .filter(({ id }) => !booked.has(id))
      .map(({ id, name }) => ({ id, name }))
      .sort(byLabel),
  }
}

/**
 * Tells whether a lesson, or an hour when a room is never free, meets a period.
 */
async function findTakenRooms(period: Period, client: QueryClientContract) {
  const { startsOn: from, endsOn: to } = period
  const years = await SchoolYear.query({ client })
    .where('startsOn', '<=', to)
    .where('endsOn', '>=', from)
  const snapshots = await Promise.all(
    years.map(({ id }) => DaySnapshot.load(id, { from, to }, client))
  )
  return (roomId: string) =>
    snapshots.some((snapshot) => {
      const isHeld = snapshot.lessons.some(
        (one) => one.roomIds.includes(roomId) && covers(period, one)
      )
      const moment = { heldOn: from, startMinute: period.startMinute, endMinute: period.endMinute }
      return isHeld || snapshot.isUnavailable(roomId, moment)
    })
}

/**
 * Closes a room, asks for one, and decides. A lesson always comes first: a booking never takes its
 * room, while a closure leaves its lessons to somebody who decides.
 */
export default class Bookings {
  readonly grants = new Set<Grant>()

  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  async ask(thing: BookedThing, period: Period, title: string, kind: BookingKind) {
    checkPeriod(period)
    if (isOver(period)) throw new BookingTooLong()
    const decides = deciding(this.rights)
    if (kind === 'closure' && decides.length === 0) throw new BookingNotFound()
    if (kind === 'closure' && 'equipmentId' in thing) throw new ReferenceNotFound()
    if (kind === 'booking' && period.startsOn !== period.endsOn) throw new BookingTooLong()
    this.use(decides.length > 0 ? decides : this.rights.of('room.book'))
    const { isActive } = await this.lockThing(thing)
    if (!isActive) throw new ReferenceNotFound()
    await this.checkFree(thing, period, kind)
    const isDecided = decides.length > 0
    return Booking.create(
      {
        roomId: null,
        equipmentId: null,
        ...thing,
        ...period,
        title,
        kind,
        state: isDecided ? 'accepted' : 'asked',
        askedBy: this.rights.personId,
        decidedBy: isDecided ? this.rights.personId : null,
        decidedAt: isDecided ? DateTime.now() : null,
      },
      { client: this.trx }
    )
  }

  async decide(id: string, version: number, isAccepted: boolean) {
    const decides = deciding(this.rights)
    if (decides.length === 0) throw new BookingNotFound()
    this.use(decides)
    const booking = await this.open(id)
    if (booking.version !== version || booking.state !== 'asked') throw new ChangedMeanwhile()
    if (isOver(booking)) throw new BookingTooLong()
    if (isAccepted) await this.checkFree(thingOf(booking), booking, 'booking')
    return booking
      .merge({
        state: isAccepted ? 'accepted' : 'refused',
        decidedBy: this.rights.personId,
        decidedAt: DateTime.now(),
        version: version + 1,
      })
      .save()
  }

  /**
   * What is over stays: it tells who had the room.
   */
  async remove(id: string) {
    const decides = deciding(this.rights)
    const booking = await this.open(id)
    const isOwn = booking.askedBy === this.rights.personId
    if (decides.length === 0 && !isOwn) throw new BookingNotFound()
    this.use(decides.length > 0 ? decides : this.rights.of('room.book'))
    if (isOver(booking)) throw new BookingTooLong()
    await booking.delete()
    return booking
  }

  private use(grants: Grant[]) {
    for (const grant of grants) this.grants.add(grant)
  }

  private async open(id: string) {
    const seen = await Booking.find(id, { client: this.trx })
    if (!seen) throw new BookingNotFound()
    await this.lockThing(thingOf(seen))
    const booking = await Booking.find(id, { client: this.trx })
    if (!booking) throw new BookingNotFound()
    return booking
  }

  /**
   * Two bookings of the same thing follow each other. A lesson changed at the same time locks its
   * year: so does a booking of a room.
   */
  private async lockThing(thing: BookedThing) {
    if ('equipmentId' in thing) return lockRow(Equipment, thing.equipmentId, this.trx)
    await this.trx.rawQuery('select id from school_years order by id for update')
    return lockRow(Room, thing.roomId, this.trx)
  }

  private async checkFree(thing: BookedThing, period: Period, kind: BookingKind) {
    const known = await Booking.query({ client: this.trx }).where(thing).where('state', 'accepted')
    if (known.some((one) => crosses(one, period))) throw new BookingClash()
    if (kind === 'closure' || 'equipmentId' in thing) return
    const isTaken = await findTakenRooms(period, this.trx)
    if (isTaken(thing.roomId)) throw new BookingClash()
  }
}

const thingOf = ({ roomId, equipmentId }: Booking): BookedThing =>
  roomId ? { roomId } : { equipmentId: equipmentId! }
