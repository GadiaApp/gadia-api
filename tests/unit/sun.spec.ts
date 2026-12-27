import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import type { Academy } from '#contracts/academies'
import { isNight } from '#services/displays/sun'

/**
 * Published hours of the sun, in the time of the place
 */
const DAYS: [Academy, string, string, string, string][] = [
  ['paris', 'Europe/Paris', '2027-01-07', '08:43', '17:11'],
  ['paris', 'Europe/Paris', '2027-06-21', '05:47', '21:58'],
  ['strasbourg', 'Europe/Paris', '2027-03-20', '06:33', '18:39'],
  ['reunion', 'Indian/Reunion', '2027-01-07', '05:43', '19:01'],
]
const MARGIN = 5

test.group('Sun', () => {
  for (const [academy, zone, day, rise, set] of DAYS)
    test(`rises and sets at the right time: ${academy}, ${day}`, ({ assert }) => {
      const at = (time: string, minutes: number) =>
        isNight(academy, DateTime.fromISO(`${day}T${time}`, { zone }).plus({ minutes }))
      assert.deepEqual([at(rise, -MARGIN), at(rise, MARGIN)], [true, false], 'sunrise')
      assert.deepEqual([at(set, -MARGIN), at(set, MARGIN)], [false, true], 'sunset')
    })
})
