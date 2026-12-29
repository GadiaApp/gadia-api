import vine from '@vinejs/vine'
import { BOOKING_KINDS } from '#models/booking'
import { day } from '#validators/day'
import { isShort } from '#validators/days'
import { line } from '#validators/people'

const id = () => vine.string().uuid().toLowerCase()
const minute = () => vine.number().withoutDecimals().range([0, 1440])

export const bookingListValidator = vine.create({ from: day(), to: day().use(isShort()) })

export const freeThingsValidator = vine.create({
  day: day(),
  startMinute: minute(),
  endMinute: minute(),
})

/**
 * A room, or a piece of equipment
 */
export const newBookingValidator = vine.create({
  roomId: id().optional().requiredIfMissing('equipmentId'),
  equipmentId: id().optional().requiredIfMissing('roomId'),
  title: line(100),
  kind: vine.enum(BOOKING_KINDS),
  startsOn: day(),
  startMinute: minute(),
  endsOn: day(),
  endMinute: minute(),
})

export const bookingDecisionValidator = vine.create({
  params: vine.object({ id: id() }),
  version: vine.number({ strict: true }).withoutDecimals().positive(),
  isAccepted: vine.boolean({ strict: true }),
})
