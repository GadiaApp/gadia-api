import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { nextMorning } from '#services/disconnection'

const ZONE = 'Europe/Paris'

const shownAt = (local: string) =>
  nextMorning(ZONE, DateTime.fromISO(local, { zone: ZONE }))?.toFormat('yyyy-MM-dd HH:mm') ?? null

test.group('Disconnection', () => {
  test('waits for the next working morning', ({ assert }) => {
    assert.isNull(shownAt('2026-10-01T07:00'))
    assert.isNull(shownAt('2026-10-01T19:59'))
    assert.equal(shownAt('2026-10-01T20:00'), '2026-10-02 07:00')
    assert.equal(shownAt('2026-10-02T06:59'), '2026-10-02 07:00')
    assert.isNull(shownAt('2026-10-02T19:59'))
    for (const local of ['2026-10-02T20:00', '2026-10-03T12:00', '2026-10-05T03:00'])
      assert.equal(shownAt(local), '2026-10-05 07:00', local)
  })

  test('stays at seven when the clocks change', ({ assert }) => {
    assert.equal(shownAt('2026-10-24T21:00'), '2026-10-26 07:00')
    assert.equal(shownAt('2027-03-27T21:00'), '2027-03-29 07:00')
  })
})
