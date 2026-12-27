import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import { writeCalendar, type CalendarEvent } from '#services/calendars/icalendar'

const now = DateTime.fromISO('2026-10-01T10:00:00Z')
const EVENT: CalendarEvent = {
  id: 'a',
  date: '2026-10-05',
  startMinute: 480,
  endMinute: 535,
  title: 'Mathématiques',
  place: 'B204',
  notes: [],
  isFree: false,
}
const write = (event: Partial<CalendarEvent> = {}, zone = 'Europe/Paris') =>
  writeCalendar({ name: 'Cours de Léa', events: [{ ...EVENT, ...event }], zone, now })
const unfold = (text: string) => text.replaceAll('\r\n ', '').split('\r\n')

test.group('Calendar file', () => {
  test('gives the hours of the school, in winter and in summer', ({ assert }) => {
    assert.include(unfold(write()), 'DTSTART:20261005T060000Z')
    assert.include(unfold(write()), 'DTEND:20261005T065500Z')
    assert.include(unfold(write({ date: '2026-11-02' })), 'DTSTART:20261102T070000Z')
    const overseas = unfold(write({}, 'Indian/Reunion'))
    assert.include(overseas, 'DTSTART:20261005T040000Z')
  })

  test('never lets a name write another line', ({ assert }) => {
    const lines = unfold(write({ title: 'A;B, C\\D\r\nATTENDEE:x', notes: ['one', 'two'] }))
    assert.include(lines, 'SUMMARY:A\\;B\\, C\\\\D\\nATTENDEE:x')
    assert.include(lines, 'DESCRIPTION:one\\ntwo')
    assert.isFalse(lines.some((line) => line.startsWith('ATTENDEE')))
  })

  test('cuts the long lines without breaking a letter', ({ assert }) => {
    const title = 'é'.repeat(100)
    const text = write({ title })
    for (const line of text.split('\r\n')) assert.isAtMost(Buffer.byteLength(line), 75)
    assert.include(unfold(text), `SUMMARY:${title}`)
    assert.notInclude(text, '\uFFFD')
  })

  test('starts and ends as a calendar does', ({ assert }) => {
    const text = write({ isFree: true })
    assert.isTrue(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'))
    assert.isTrue(text.endsWith('END:VCALENDAR\r\n'))
    assert.include(text, 'TRANSP:TRANSPARENT')
  })
})
