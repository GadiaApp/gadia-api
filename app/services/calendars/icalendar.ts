import { DateTime } from 'luxon'

export interface CalendarEvent {
  id: string
  date: string
  startMinute: number
  endMinute: number
  title: string
  place: string
  notes: string[]

  /**
   * Leaves the person available at this time
   */
  isFree: boolean
}

interface Calendar {
  name: string
  events: CalendarEvent[]
  zone: string
  now: DateTime
}

const LONGEST_LINE = 75

const escape = (text: string) =>
  text
    .replace(/[\\;,]/g, (mark) => `\\${mark}`)
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/\p{Cc}/gu, '')

/**
 * Cuts a line that is too long in bytes, between two letters. The next part
 * starts with a space, which counts too.
 */
function fold(line: string): string {
  const parts: string[] = []
  let part = ''
  let size = 0
  for (const letter of line) {
    const weight = Buffer.byteLength(letter)
    if (size + weight > LONGEST_LINE) {
      parts.push(part)
      part = ' '
      size = 1
    }
    part += letter
    size += weight
  }
  return [...parts, part].join('\r\n')
}

const asMoment = (date: DateTime) => date.toUTC().toFormat("yyyyMMdd'T'HHmmss'Z'")

function momentOf(day: string, minute: number, zone: string) {
  const midnight = DateTime.fromISO(day, { zone })
  return asMoment(midnight.set({ hour: Math.floor(minute / 60), minute: minute % 60 }))
}

/**
 * Writes a file that every calendar reads (RFC 5545). The hours are in universal
 * time: no table of time zones is needed.
 */
export function writeCalendar({ name, events, zone, now }: Calendar): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Gadia//Timetable//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escape(name)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ]
  for (const event of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.id}@gadia`,
      `DTSTAMP:${asMoment(now)}`,
      `DTSTART:${momentOf(event.date, event.startMinute, zone)}`,
      `DTEND:${momentOf(event.date, event.endMinute, zone)}`,
      `SUMMARY:${escape(event.title)}`
    )
    if (event.place) lines.push(`LOCATION:${escape(event.place)}`)
    if (event.notes.length > 0) lines.push(`DESCRIPTION:${escape(event.notes.join('\n'))}`)
    if (event.isFree) lines.push('TRANSP:TRANSPARENT')
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map((line) => `${fold(line)}\r\n`).join('')
}
