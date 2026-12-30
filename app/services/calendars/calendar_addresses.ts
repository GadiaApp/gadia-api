import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ANY_ENTRY } from '#contracts/sign_in'
import { CalendarNotFound } from '#exceptions/calendar_exceptions'
import Account from '#models/account'
import CalendarAddress from '#models/calendar_address'
import { today } from '#services/calendar'
import { calendarName, describeEvent } from '#services/calendars/calendar_texts'
import { writeCalendar } from '#services/calendars/icalendar'
import RightsService, { type Rights } from '#services/rights_service'
import { listOwnSchedules, readOwnLessons, type Days, type OwnSchedule } from '#services/schedules'
import { hashToken, newToken } from '#services/secret'
import env from '#start/env'

type Target = Pick<OwnSchedule, 'kind'> & { personId: string }

const SHOWN = { before: { weeks: 2 }, after: { weeks: 12 } }

/**
 * The last reading is written at most once in this time
 */
const LAST_READ_PRECISION = { minutes: 5 }

async function findOwn(rights: Rights, { kind, personId }: Target) {
  const schedules = await listOwnSchedules(rights)
  return schedules.find((one) => one.kind === kind && one.id === personId) ?? null
}

function daysAround(day: string): Days {
  const date = DateTime.fromISO(day)
  return {
    from: date.minus(SHOWN.before).toISODate()!,
    to: date.plus(SHOWN.after).toISODate()!,
  }
}

/**
 * Calendars like an address that ends with the kind of the file
 */
export const tokenOf = (name: string) => name.replace(/\.ics$/, '')

/**
 * Finds the address of a token, of which only the fingerprint is kept.
 */
export async function findCalendar(token: string) {
  return CalendarAddress.query().where('tokenHash', hashToken(token)).preload('account').first()
}

/**
 * The addresses of an account. Only its owner makes, lists and removes them.
 */
export default class CalendarAddresses {
  constructor(private accountId: string) {}

  async list() {
    return CalendarAddress.query().where('accountId', this.accountId).orderBy('createdAt')
  }

  /**
   * Returns the only copy of the token. The former address of the same timetable
   * stops at once.
   */
  async open(rights: Rights, target: Target, trx: TransactionClientContract) {
    if (!(await findOwn(rights, target))) throw new CalendarNotFound()
    await Account.query({ client: trx }).where('id', this.accountId).forUpdate().firstOrFail()
    const { accountId } = this
    await CalendarAddress.query({ client: trx })
      .where({ accountId, ...target })
      .delete()
    const token = newToken()
    const values = { accountId, ...target, tokenHash: hashToken(token) }
    await CalendarAddress.create(values, { client: trx })
    return token
  }

  async remove(id: string, trx: TransactionClientContract) {
    const { accountId } = this
    const [count] = await CalendarAddress.query({ client: trx }).where({ accountId, id }).delete()
    if (Number(count) === 0) throw new CalendarNotFound()
  }
}

/**
 * Writes the calendar of an address. The rights of its owner are read again each
 * time: a guardian who lost their access gets nothing more, nor does anybody once
 * their space is closed.
 */
export async function readCalendar(token: string, now: DateTime = DateTime.now()) {
  const address = await findCalendar(token)
  if (address?.account.status !== 'active') throw new CalendarNotFound()
  const day = today(undefined, now)
  const rights = await new RightsService().load(address.account.personId, day, ANY_ENTRY)
  const own = await findOwn(rights, address)
  if (!own) throw new CalendarNotFound()

  const { lastReadAt } = address
  if (!lastReadAt || lastReadAt.plus(LAST_READ_PRECISION) <= now)
    await CalendarAddress.query().where('id', address.id).update({ lastReadAt: now.toJSDate() })

  const lessons = await readOwnLessons(own, daysAround(rights.day))
  return writeCalendar({
    name: calendarName(own),
    events: lessons.map((lesson) => describeEvent(lesson, own.kind)),
    zone: env.get('TZ'),
    now,
  })
}
