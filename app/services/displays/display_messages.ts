import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { MessagePlace } from '#contracts/displays'
import {
  DisplayNotFound,
  MessageDates,
  MessageNotFound,
  MessageOver,
} from '#exceptions/display_exceptions'
import Display from '#models/display'
import DisplayMessage from '#models/display_message'
import { urgentEnd } from '#services/displays/shown_messages'
import { describeName } from '#services/names'
import env from '#start/env'

const KEPT_DAYS = 60

interface NewMessage {
  title: string
  text: string
  place: MessagePlace
  startsOn: string | null
  startMinute: number | null
  endsOn: string | null
  endMinute: number | null
  displayIds: string[]
}

function readMoment(day: string | null, minute: number | null) {
  if (day === null || minute === null) return null
  return DateTime.fromISO(day, { zone: env.get('TZ') }).set({
    hour: Math.floor(minute / 60),
    minute: minute % 60,
  })
}

/**
 * An urgent message starts now and has no end. The others have both.
 */
function readPeriod({ place, ...values }: NewMessage) {
  const now = DateTime.now()
  const startsAt = readMoment(values.startsOn, values.startMinute)
  const endsAt = readMoment(values.endsOn, values.endMinute)
  if (place === 'urgent') {
    if (startsAt || endsAt) throw new MessageDates()
    return { startsAt: now, endsAt: null }
  }
  if (!startsAt || !endsAt || endsAt <= startsAt || endsAt <= now) throw new MessageDates()
  return { startsAt, endsAt }
}

/**
 * The last display that still shows it
 */
function endOf(
  { place, startsAt, endsAt, displays }: DisplayMessage,
  all: Pick<Display, 'onUntilMinute'>[]
) {
  if (place !== 'urgent') return endsAt!
  const targets = displays.length > 0 ? displays : all
  const ends = targets.map(({ onUntilMinute }) => urgentEnd(startsAt, onUntilMinute))
  return DateTime.max(urgentEnd(startsAt, null), ...ends)!
}

function stateOf(message: DisplayMessage, all: Display[], now: DateTime) {
  if (message.stoppedAt || endOf(message, all) <= now) return 'over' as const
  return message.startsAt > now ? ('upcoming' as const) : ('current' as const)
}

export async function listMessages() {
  const now = DateTime.now()
  const oldest = now.minus({ days: KEPT_DAYS }).toJSDate()
  const all = await Display.query().whereNull('removedAt')
  const messages = await DisplayMessage.query()
    .where((recent) => recent.where('startsAt', '>', oldest).orWhere('endsAt', '>', oldest))
    .preload('displays')
    .preload('author')
    .orderBy('startsAt', 'desc')
    .orderBy('id')
  return messages.map((one) => ({
    id: one.id,
    title: one.title,
    text: one.text,
    place: one.place,
    state: stateOf(one, all, now),
    startsAt: one.startsAt.toUTC().toISO()!,
    endsAt: one.endsAt?.toUTC().toISO() ?? null,
    writtenBy: describeName(one.author),
    displayIds: one.displays.map(({ id }) => id),
  }))
}

export async function writeMessage(
  values: NewMessage,
  personId: string,
  trx: TransactionClientContract
) {
  const { title, text, place, displayIds } = values
  const known = await Display.query({ client: trx })
    .whereIn('id', displayIds)
    .whereNull('removedAt')
  if (known.length < displayIds.length) throw new DisplayNotFound()
  const message = await DisplayMessage.create(
    { title, text, place, ...readPeriod(values), writtenBy: personId },
    { client: trx }
  )
  await message.related('displays').attach(displayIds, trx)
  return message
}

export async function stopMessage(id: string, personId: string, trx: TransactionClientContract) {
  const message = await DisplayMessage.query({ client: trx }).where({ id }).forUpdate().first()
  if (!message) throw new MessageNotFound()
  if (message.stoppedAt || (message.endsAt && message.endsAt <= DateTime.now()))
    throw new MessageOver()
  return message.merge({ stoppedAt: DateTime.now(), stoppedBy: personId }).save()
}
