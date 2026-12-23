import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import { dayBefore, today } from '#services/calendar'

test.group('Calendar', () => {
  test('uses the time zone of the school', ({ assert }) => {
    const evening = DateTime.fromISO('2026-08-31T23:30:00Z')
    assert.equal(today('Europe/Paris', evening), '2026-09-01')
    assert.equal(today('UTC', evening), '2026-08-31')
  })

  test('gives the day before', ({ assert }) => {
    assert.equal(dayBefore('2027-03-01'), '2027-02-28')
    assert.equal(dayBefore('2027-01-01'), '2026-12-31')
  })
})
