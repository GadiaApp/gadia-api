import { DateTime } from 'luxon'
import { USUAL_CLOSING, type MessagePlace } from '#contracts/displays'
import DisplayMessage from '#models/display_message'
import env from '#start/env'

export interface ShownMessage {
  id: string
  title: string
  text: string
  place: MessagePlace
  startsAt: string
  endsAt: string
}

/**
 * An urgent message ends by itself in the evening: when the display goes off, or at
 * 20:00 when it is always on. After that, it ends with the day: it would otherwise
 * fill the displays of the next one.
 */
export function urgentEnd(startsAt: DateTime, onUntilMinute: number | null) {
  const start = startsAt.setZone(env.get('TZ'))
  const closing = onUntilMinute ?? USUAL_CLOSING
  const end = start.startOf('day').set({ hour: Math.floor(closing / 60), minute: closing % 60 })
  return end > start ? end : start.startOf('day').plus({ days: 1 })
}

/**
 * Lists the current messages of a display, the oldest first.
 */
export async function listShownMessages(
  { id, onUntilMinute }: { id: string; onUntilMinute: number | null },
  now: DateTime
): Promise<ShownMessage[]> {
  const moment = now.toJSDate()
  const rows = await DisplayMessage.query()
    .whereNull('stoppedAt')
    .where('startsAt', '<=', moment)
    .where((open) => open.whereNull('endsAt').orWhere('endsAt', '>', moment))
    .where((reached) =>
      reached
        .whereRaw(
          `not exists (select from display_message_targets t where t.message_id = display_messages.id)`
        )
        .orWhereRaw(
          `exists (select from display_message_targets t
            where t.message_id = display_messages.id and t.display_id = ?)`,
          [id]
        )
    )
    .orderBy('startsAt')
    .orderBy('id')
  return rows
    .filter(({ place, startsAt }) => place !== 'urgent' || urgentEnd(startsAt, onUntilMinute) > now)
    .map(({ id: messageId, title, text, place, startsAt, endsAt }) => ({
      id: messageId,
      title,
      text,
      place,
      startsAt: startsAt.toUTC().toISO()!,
      endsAt: (endsAt ?? urgentEnd(startsAt, onUntilMinute)).toUTC().toISO()!,
    }))
}
