import vine from '@vinejs/vine'
import Room from '#models/room'
import Site from '#models/site'
import { readTakenRooms } from '#services/bookings/room_bookings'
import { definePanel } from '#services/displays/panel'
import { byLabel } from '#services/names'

const settings = vine.create({ siteId: vine.string().uuid().nullable() })

/**
 * Rooms without a lesson nor a booking now, among those that the school opens to the pupils:
 * another one can be locked, or dangerous. Outside the hours of the lessons, "isOpen" is false: no
 * room is offered, and the display says why.
 */
export default definePanel({
  check: (values) => settings.validate(values),
  async read({ siteId }, { school }) {
    const last = school.hours.at(-1)
    const first = school.hours[0]
    const isOpen =
      first && last && first.startMinute <= school.minute && school.minute < last.endMinute
    if (!isOpen) return { kind: 'free_rooms' as const, isOpen: false, sites: [], rooms: [] }

    const query = Room.query().where({ isActive: true, isOpenToPupils: true })
    if (siteId) query.where({ siteId })
    const rooms = await query
    const ids = rooms.map(({ id }) => id)
    const lessons = await school.readLessons(ids)
    const taken = await readTakenRooms(school.day, ids)
    const free = rooms.flatMap(({ id, name, siteId: site }) => {
      const own = [
        ...lessons.filter((one) => !one.isCancelled && one.rooms.some((room) => room.id === id)),
        ...taken.filter(({ roomId }) => roomId === id),
      ].filter(({ endMinute }) => endMinute > school.minute)
      const next = Math.min(...own.map(({ startMinute }) => startMinute))
      if (next <= school.minute) return []
      return [{ id, name, siteId: site, untilMinute: own.length > 0 ? next : null }]
    })
    const sites = await Site.query().whereIn(
      'id',
      free.map((room) => room.siteId)
    )
    return {
      kind: 'free_rooms' as const,
      isOpen: true,
      sites: sites.map(({ id, name }) => ({ id, name })).sort(byLabel),
      rooms: free.sort(byLabel),
    }
  },
  isEmpty: ({ rooms }) => rooms.length === 0,
  empty: { kind: 'free_rooms' as const, isOpen: false, sites: [], rooms: [] },
})
