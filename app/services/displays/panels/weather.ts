import vine from '@vinejs/vine'
import { definePanel } from '#services/displays/panel'
import { readTownWeather } from '#services/weather/town_weather'

const settings = vine.create({})

/**
 * Weather of the town, now and later in the day. When it cannot be read, the display says so.
 */
export default definePanel({
  check: (values) => settings.validate(values),
  async read() {
    return { kind: 'weather' as const, ...(await readTownWeather()) }
  },
  isEmpty: () => false,
  empty: { kind: 'weather' as const, isAvailable: false, town: null, readAt: null, moments: [] },
})
