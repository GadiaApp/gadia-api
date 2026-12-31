import vine from '@vinejs/vine'
import { definePanel } from '#services/displays/panel'
import { MOST_STATIONS } from '#services/transit/transit_settings'
import { readBoard } from '#services/transit/station_board'

const settings = vine.create({
  stationIds: vine
    .array(vine.string().uuid().toLowerCase())
    .minLength(1)
    .maxLength(MOST_STATIONS)
    .distinct(),
})

/**
 * What leaves next from the stations near the school. Without a timetable for today, the display
 * says so rather than nothing.
 */
export default definePanel({
  check: (values) => settings.validate(values),
  async read({ stationIds }, { now }) {
    return { kind: 'departures' as const, ...(await readBoard(stationIds, now)) }
  },
  isEmpty: ({ isAvailable, departures }) => isAvailable && departures.length === 0,
  empty: { kind: 'departures' as const, isAvailable: true, sources: [], departures: [] },
})
