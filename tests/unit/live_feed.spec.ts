import { test } from '@japa/runner'
import { FeedUnreadable, readAlerts, readUpdates } from '#services/transit/live_feed'

type Value = number | string | Uint8Array

function varint(value: number | bigint): number[] {
  const bytes: number[] = []
  let left = BigInt.asUintN(64, BigInt(value))
  while (left > 127n) {
    bytes.push(Number(left & 127n) | 128)
    left >>= 7n
  }
  return [...bytes, Number(left)]
}

/**
 * Writes a message of the format of the live feeds, from the number of each field
 */
function message(...fields: [number, Value][]): Uint8Array {
  return Uint8Array.from(
    fields.flatMap(([field, value]) => {
      if (typeof value === 'number') return [...varint(field << 3), ...varint(value)]
      const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value
      return [...varint((field << 3) | 2), ...varint(bytes.length), ...bytes]
    })
  )
}

const AT = 1_798_725_695
const feed = (...entities: Uint8Array[]) =>
  message(
    [1, message([1, '2.0'], [3, AT])],
    ...entities.map((one): [number, Value] => [2, message([1, 'e'], [3, one])])
  )
const alertFeed = (alert: Uint8Array) =>
  message([1, message([1, '2.0'], [3, AT])], [2, message([1, 'e'], [5, alert])])
const translated = (...texts: [string, string?][]) =>
  message(
    ...texts.map(([text, language]): [number, Value] => [
      1,
      message([1, text], ...(language ? [[2, language] as [number, Value]] : [])),
    ])
  )

const EMPTY = Array.from({ length: 50_001 }, (): [number, Value] => [2, ''])

test.group('Live times', () => {
  test('give the hour of each stop, late or early', ({ assert }) => {
    const trip = message([1, 'trip-1'], [3, '20261231'], [5, '09'])
    const late = message([1, 4], [4, 'QUAY'], [3, message([1, 120], [2, AT + 120])])
    const early = message([1, 5], [4, 'NEXT'], [2, message([1, -60])])
    const { at, trips } = readUpdates(feed(message([1, trip], [2, late], [2, early])))
    assert.equal(at, AT)
    assert.deepEqual(trips, [
      {
        tripId: 'trip-1',
        day: '2026-12-31',
        isCancelled: false,
        stops: [
          { sequence: 4, stopId: 'QUAY', time: AT + 120, delay: 120, isSkipped: false },
          { sequence: 5, stopId: 'NEXT', time: null, delay: -60, isSkipped: false },
        ],
      },
    ])
  })

  test('tell a trip that does not run, and a stop that is not served', ({ assert }) => {
    const cancelled = message([1, message([1, 'a'], [4, 3])])
    const skipping = message([1, message([1, 'b'])], [2, message([4, 'QUAY'], [5, 1])])
    const { trips } = readUpdates(feed(cancelled, skipping))
    assert.deepEqual(
      trips.map(({ tripId, isCancelled }) => [tripId, isCancelled]),
      [
        ['a', true],
        ['b', false],
      ]
    )
    assert.isTrue(trips[1].stops[0].isSkipped)
    assert.isNull(trips[1].stops[0].sequence)
  })

  test('refuse a feed that is {name}')
    .with([
      { name: 'cut', bytes: feed(message([1, message([1, 'trip'])])).slice(0, -3) },
      { name: 'a web page', bytes: new TextEncoder().encode('<!doctype html><html></html>') },
      { name: 'empty', bytes: new Uint8Array() },
      { name: 'full of empty values', bytes: message([1, message([1, '2.0'])], ...EMPTY) },
      { name: 'a number without end', bytes: new Uint8Array(40).fill(255) },
    ])
    .run(({ assert }, { bytes }) => {
      assert.throws(() => readUpdates(bytes), FeedUnreadable)
    })
})

test.group('Disruptions', () => {
  test('with an endless text are cut', ({ assert }) => {
    const alert = message([5, message([2, '07'])], [10, translated(['Travaux '.repeat(500)])])
    const [{ text }] = readAlerts(alertFeed(alert))
    assert.lengthOf(text, 300)
    assert.isTrue(text.endsWith('…'))
  })

  test('are read in French, with the lines, the stops and the periods', ({ assert }) => {
    const alert = message(
      [1, message([1, AT], [2, AT + 60])],
      [5, message([2, '07'])],
      [5, message([5, 'QUAY'])],
      [10, translated(['Stop moved', 'en'], ['Arrêt déplacé', 'fr'])]
    )
    assert.deepEqual(readAlerts(alertFeed(alert)), [
      {
        routeIds: ['07'],
        stopIds: ['QUAY'],
        text: 'Arrêt déplacé',
        periods: [{ from: AT, until: AT + 60 }],
      },
    ])
  })

  test('about one line at one stop do not reach the rest of the line', ({ assert }) => {
    const alert = message([5, message([2, '07'], [5, 'QUAY'])], [10, translated(['Travaux'])])
    const [{ routeIds, stopIds, text }] = readAlerts(alertFeed(alert))
    assert.deepEqual(
      { routeIds, stopIds, text },
      { routeIds: [], stopIds: ['QUAY'], text: 'Travaux' }
    )
  })
})
