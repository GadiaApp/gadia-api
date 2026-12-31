/**
 * Reader of GTFS-RT, the live format of the transit networks: what is late, what does not run, and
 * what is disrupted. Only the fields that a display shows are read.
 */

export class FeedUnreadable extends Error {}

export interface LiveStop {
  sequence: number | null
  stopId: string | null

  /**
   * Seconds since 1970. Without it, the delay applies to the hour of the timetable.
   */
  time: number | null
  delay: number | null
  isSkipped: boolean
}

export interface LiveTrip {
  tripId: string

  /**
   * Day of service, when the network gives it: the same trip runs on many days
   */
  day: string | null
  isCancelled: boolean
  stops: LiveStop[]
}

export interface TransitAlert {
  routeIds: string[]
  stopIds: string[]
  text: string

  /**
   * Seconds since 1970. None: for as long as the feed holds it.
   */
  periods: { from: number | null; until: number | null }[]
}

/**
 * The largest networks of France stay far below. A feed made of empty values would otherwise fill
 * the memory of the server that reads it.
 */
const MOST_FIELDS = 1_500_000
const MOST_ENTITIES = 50_000
const LONGEST_NOTICE = 300

const LONGEST_NUMBER = 10
const LARGEST_SCALE = 128 ** 6
const CANCELLED = 3
const DELETED = 7
const SKIPPED = 1

/**
 * How a value is written: a number, eight bytes, a block with its length, or four bytes
 */
const NUMBER = 0
const EIGHT_BYTES = 1
const BLOCK = 2
const FOUR_BYTES = 5

const decoder = new TextDecoder()

/**
 * Values of a message, under the number of their field
 */
class Message {
  private readonly numbers = new Map<number, number>()
  private readonly blocks = new Map<number, Uint8Array[]>()
  private position = 0

  /**
   * "budget" is shared by all the messages of a feed
   */
  constructor(
    private readonly bytes: Uint8Array,
    private readonly budget: { fields: number }
  ) {
    while (this.position < bytes.length) {
      if (budget.fields-- <= 0) throw new FeedUnreadable('The feed holds too much')
      this.readField()
    }
  }

  number(field: number) {
    return this.numbers.get(field) ?? null
  }

  text(field: number) {
    const block = this.blocks.get(field)?.at(-1)
    return block ? decoder.decode(block) : null
  }

  messages(field: number) {
    return (this.blocks.get(field) ?? []).map((block) => new Message(block, this.budget))
  }

  message(field: number) {
    const block = this.blocks.get(field)?.at(-1)
    return block ? new Message(block, this.budget) : null
  }

  count(field: number) {
    return this.blocks.get(field)?.length ?? 0
  }

  /**
   * One after another: a large feed is never decoded as a whole
   */
  *each(field: number) {
    for (const block of this.blocks.get(field) ?? []) yield new Message(block, this.budget)
  }

  private readField() {
    const key = this.readNumber()
    const [field, kind] = [Math.floor(key / 8), key % 8]
    if (kind === NUMBER) this.numbers.set(field, this.readNumber())
    else if (kind === BLOCK) {
      const block = this.take(this.readNumber())
      const known = this.blocks.get(field)
      if (known) known.push(block)
      else this.blocks.set(field, [block])
    } else if (kind === EIGHT_BYTES) this.take(8)
    else if (kind === FOUR_BYTES) this.take(4)
    else throw new FeedUnreadable('Unknown kind of value')
  }

  /**
   * Most numbers are short. The others, and those below zero, need all their 64 bits.
   */
  private readNumber() {
    const start = this.position
    let value = 0
    for (let scale = 1; scale <= LARGEST_SCALE; scale *= 128) {
      const byte = this.readByte()
      value += (byte & 127) * scale
      if (byte < 128) return value
    }
    this.position = start
    return this.readLongNumber()
  }

  private readLongNumber() {
    let value = 0n
    for (let index = 0; index < LONGEST_NUMBER; index++) {
      const byte = this.readByte()
      value |= BigInt(byte & 127) << BigInt(index * 7)
      if (byte < 128) return Number(BigInt.asIntN(64, value))
    }
    throw new FeedUnreadable('A number is too long')
  }

  private readByte() {
    if (this.position >= this.bytes.length) throw new FeedUnreadable('The feed is cut')
    return this.bytes[this.position++]
  }

  private take(length: number) {
    const end = this.position + length
    if (length < 0 || end > this.bytes.length) throw new FeedUnreadable('The feed is cut')
    const part = this.bytes.subarray(this.position, end)
    this.position = end
    return part
  }
}

/**
 * Every feed starts with a header that has a version
 */
function openFeed(bytes: Uint8Array) {
  const feed = new Message(bytes, { fields: MOST_FIELDS })
  const header = feed.message(1)
  if (!header?.text(1)) throw new FeedUnreadable('This is not a live feed')
  if (feed.count(2) > MOST_ENTITIES) throw new FeedUnreadable('The feed holds too much')
  return { at: header.number(3), entities: feed.each(2) }
}

const dayOf = (text: string | null) =>
  text && /^\d{8}$/.test(text) ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}` : null

/**
 * The departure counts. The last stop of a trip only has an arrival.
 */
function describeStop(stop: Message): LiveStop {
  const event = stop.message(3) ?? stop.message(2)
  return {
    sequence: stop.number(1),
    stopId: stop.text(4),
    time: event?.number(2) || null,
    delay: event?.number(1) ?? null,
    isSkipped: stop.number(5) === SKIPPED,
  }
}

/**
 * Reads the trips that run now. "at" is when the network wrote the feed, in seconds since 1970.
 */
export function readUpdates(bytes: Uint8Array): { at: number | null; trips: LiveTrip[] } {
  const { at, entities } = openFeed(bytes)
  const trips = Iterator.from(entities).flatMap((entity) => {
    const update = entity.message(3)
    const trip = update?.message(1)
    const tripId = trip?.text(1)
    if (!update || !trip || !tripId) return []
    const relation = trip.number(4)
    return [
      {
        tripId,
        day: dayOf(trip.text(3)),
        isCancelled: relation === CANCELLED || relation === DELETED,
        stops: update.messages(2).map(describeStop),
      },
    ]
  })
  return { at, trips: [...trips] }
}

/**
 * A text without a language is in the one of the network
 */
function inFrench(text: Message | null) {
  const versions = text?.messages(1) ?? []
  const french = versions.find((one) => one.text(2)?.toLowerCase().startsWith('fr'))
  const plain = versions.find((one) => !one.text(2))
  const found = (french ?? plain ?? versions.at(0))?.text(1)?.trim() ?? ''
  return found.length > LONGEST_NOTICE ? `${found.slice(0, LONGEST_NOTICE - 1)}…` : found
}

export function readAlerts(bytes: Uint8Array): TransitAlert[] {
  const { entities } = openFeed(bytes)
  const alerts = Iterator.from(entities).flatMap((entity) => {
    const alert = entity.message(5)
    const text = inFrench(alert?.message(10) ?? null)
    if (!alert || !text) return []
    const concerned = alert.messages(5).map((one) => ({ route: one.text(2), stop: one.text(5) }))
    return [
      {
        routeIds: concerned.flatMap(({ route, stop }) => (route && !stop ? [route] : [])),
        stopIds: concerned.flatMap(({ stop }) => (stop ? [stop] : [])),
        text,
        periods: alert
          .messages(1)
          .map((one) => ({ from: one.number(1) || null, until: one.number(2) || null })),
      },
    ]
  })
  return [...alerts]
}
