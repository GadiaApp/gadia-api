import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import type { LiveTrip } from '#services/transit/live_feed'
import { listNextDepartures, type PlannedDeparture } from '#services/transit/next_departures'

const ZONE = 'Europe/Paris'
const at = (text: string) => DateTime.fromISO(text, { zone: ZONE })
const HOUR = 3600

const planned = (values: Partial<PlannedDeparture> = {}): PlannedDeparture => ({
  ...{ mode: 'other', color: null, textColor: null },
  ...{ stopId: 'Q1', tripId: 'T1', routeId: 'R1', sequence: 3, line: '9', destination: 'Gare' },
  ...{ day: '2027-01-05', seconds: 8 * HOUR },
  ...values,
})
const live = (values: Partial<LiveTrip> = {}, stop: Partial<LiveTrip['stops'][number]> = {}) => ({
  ...{ tripId: 'T1', day: '2027-01-05', isCancelled: false },
  stops: [{ sequence: 3, stopId: 'Q1', time: null, delay: null, isSkipped: false, ...stop }],
  ...values,
})
const list = (now: string, departures: PlannedDeparture[], trips: LiveTrip[] | null = null) =>
  listNextDepartures(departures, { now: at(now), zone: ZONE, trips }).map((one) => [
    one.at.setZone(ZONE).toFormat('dd HH:mm'),
    one.isLive,
  ])

test.group('Next departures', () => {
  test('come in order, without those that have left', ({ assert }) => {
    const departures = [
      planned({ tripId: 'late', seconds: 9 * HOUR }),
      planned({ tripId: 'gone', seconds: 7 * HOUR }),
      planned({ tripId: 'soon' }),
    ]
    assert.deepEqual(list('2027-01-05T07:55', departures), [
      ['05 08:00', false],
      ['05 09:00', false],
    ])
  })

  test('after midnight belong to the day before', ({ assert }) => {
    const night = planned({ seconds: 24.5 * HOUR })
    assert.deepEqual(list('2027-01-06T00:10', [night]), [['06 00:30', false]])
  })

  test('keep their hour on the day when the clocks change', ({ assert }) => {
    const departure = planned({ day: '2027-03-28' })
    assert.deepEqual(list('2027-03-28T07:00', [departure]), [['28 08:00', false]])
  })

  test('take the hour of the live feed, or the delay', ({ assert }) => {
    const time = at('2027-01-05T08:04').toSeconds()
    assert.deepEqual(list('2027-01-05T08:01', [planned()], [live({}, { time })]), [
      ['05 08:04', true],
    ])
    assert.deepEqual(list('2027-01-05T08:01', [planned()], [live({}, { delay: 360 })]), [
      ['05 08:06', true],
    ])
  })

  test('early and already gone are not shown', ({ assert }) => {
    const time = at('2027-01-05T07:57').toSeconds()
    assert.isEmpty(list('2027-01-05T07:58', [planned()], [live({}, { time })]))
  })

  test('leave out a trip that does not run, and a stop that is not served', ({ assert }) => {
    assert.isEmpty(list('2027-01-05T07:55', [planned()], [live({ isCancelled: true })]))
    assert.isEmpty(list('2027-01-05T07:55', [planned()], [live({}, { isSkipped: true })]))
  })

  test('do not take the delay of the same trip on another day', ({ assert }) => {
    const other = live({ day: '2027-01-04', isCancelled: true })
    assert.deepEqual(list('2027-01-05T07:55', [planned()], [other]), [['05 08:00', false]])
  })

  test('take the delay of the stop before when their own is not told', ({ assert }) => {
    const before = live({}, { sequence: 1, stopId: 'Q0', delay: 120 })
    assert.deepEqual(list('2027-01-05T07:55', [planned()], [before]), [['05 08:02', true]])
  })
})
