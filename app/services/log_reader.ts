import { DateTime } from 'luxon'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { SecurityEventKind } from '#contracts/logs'
import { type Action, ACTIONS } from '#contracts/rights'
import DataAccess from '#models/data_access'
import Course from '#models/course'
import Group from '#models/group'
import Person from '#models/person'
import SecurityEvent from '#models/security_event'
import Timetable from '#models/timetable'
import FamilyService from '#services/family_service'
import { describeName } from '#services/names'
import type { Rights } from '#services/rights_service'
import env from '#start/env'

const PER_PAGE = 50

/**
 * Targets that are not people
 */
const THINGS = ['group', 'course', 'structure', 'import', 'timetable', 'incident']

/**
 * What tells that a pupil has a problem, or needs help
 */
const CONFIDENTIAL = ACTIONS.filter((action) =>
  /^(record|sanction|detention|support)\./.test(action)
)

interface Filters {
  personId?: string
  from?: string
  until?: string
  before?: string
}

/**
 * What people read about their own account. The rest is about their family or
 * their work, and has its own pages.
 */
const OWN_KINDS: SecurityEventKind[] = [
  'signed_in',
  'sign_in_failed',
  'sign_in_blocked',
  'signed_out',
  'code_issued',
  'code_refused',
  'activated',
  'account_disabled',
  'account_enabled',
  'password_changed',
  'password_refused',
  'sessions_closed',
  'mfa_added',
  'mfa_removed',
  'mfa_refused',
  'second_step_abandoned',
  'backup_codes_renewed',
  'backup_code_used',
  'recovery_email_changed',
  'calendar_opened',
  'calendar_removed',
  'password_link_sent',
  'password_reset',
]

const startOf = (day: string) => DateTime.fromISO(day, { zone: env.get('TZ') })
const asText = (date: DateTime) => date.toUTC().toISO()!

/**
 * Keeps the lines of some days, in the time zone of the school, both included.
 */
function between(query: ModelQueryBuilderContract<any>, { from, until }: Filters) {
  if (from) query.where('createdAt', '>=', startOf(from).toJSDate())
  if (until) query.where('createdAt', '<', startOf(until).plus({ days: 1 }).toJSDate())
}

/**
 * Reads a page from the newest line. The next one starts from the last line
 * that was read, not from a number: lines keep being added in the meantime.
 */
async function readPage<Row extends { id: string }>(
  query: ModelQueryBuilderContract<any, Row>,
  table: 'security_events' | 'data_accesses',
  before?: string
) {
  if (before) {
    const last = `select created_at, id from ${table} where id = ?`
    query.whereRaw(`(created_at, id) < (${last})`, [before])
  }
  const rows = await query
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(PER_PAGE + 1)
  const page = rows.slice(0, PER_PAGE)
  return { rows: page, next: rows.length > PER_PAGE ? page[PER_PAGE - 1].id : null }
}

/**
 * Finds the names as they are today. Someone who was deleted has none.
 */
async function namePeople(ids: (string | null)[]) {
  const known = [...new Set(ids.filter((id) => id !== null))]
  const people = await Person.query().whereIn('id', known)
  const names = new Map(people.map((person) => [person.id, describeName(person)]))
  return (id: string | null) =>
    id === null ? null : (names.get(id) ?? { id, firstName: null, lastName: null })
}

/**
 * Reads the logs. Nothing here changes them.
 */
export default class LogReader {
  async security({ kind, ...filters }: Filters & { kind?: SecurityEventKind }) {
    const { personId, before } = filters
    const query = SecurityEvent.query()
    between(query, filters)
    if (kind) query.where({ kind })
    if (personId) query.where((either) => either.where({ personId }).orWhere('actorId', personId))

    const { rows, next } = await readPage(query, 'security_events', before)
    const nameOf = await namePeople(rows.flatMap((row) => [row.personId, row.actorId]))
    const events = rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      detail: row.detail,
      person: nameOf(row.personId),
      actor: nameOf(row.actorId),
      address: row.address,
      userAgent: row.userAgent,
      createdAt: asText(row.createdAt),
    }))
    return { events, next }
  }

  /**
   * Whoever reads the log can be a parent too: it does not tell them who else has written to the
   * school about their own family, nor what the school notes of it. Only those who handle the record
   * of the pupils read whose record was opened.
   */
  async accesses(
    { action, ...filters }: Filters & { action?: Action },
    reader: Pick<Rights, 'personId' | 'can'>
  ) {
    const { personId, before } = filters
    const { personId: readerId } = reader
    const isBlind = !reader.can('record.handle')
    const family = await new FamilyService().relativesOf(readerId)
    const query = DataAccess.query().whereNot((line) =>
      line
        .whereIn('action', ['absence.justify', ...CONFIDENTIAL])
        .whereIn('targetId', [...family, readerId])
        .whereNot('personId', readerId)
    )
    between(query, filters)
    if (action) query.where({ action })
    if (personId) {
      query.where((either) =>
        either.where({ personId }).orWhere((target) => {
          target.where('targetId', personId)
          if (isBlind) target.whereNotIn('action', CONFIDENTIAL)
        })
      )
    }

    const { rows, next } = await readPage(query, 'data_accesses', before)
    const isHidden = ({ action: done }: DataAccess) => isBlind && CONFIDENTIAL.includes(done)
    const nameOf = await namePeople(rows.flatMap((row) => [row.personId, row.lentBy, row.targetId]))
    const groups = await Group.findMany(
      rows.filter(({ targetKind }) => targetKind === 'group').map(({ targetId }) => targetId!)
    )
    const courses = await Course.query()
      .whereIn(
        'id',
        rows
          .filter(({ targetKind }) => targetKind === 'course')
          .flatMap((row) => row.targetId ?? [])
      )
      .preload('subject')
    const courseNames = new Map(courses.map(({ id, subject }) => [id, subject.name]))
    const groupNames = new Map(groups.map(({ id, name }) => [id, name]))
    const timetables = await Timetable.findMany(
      rows
        .filter(({ targetKind }) => targetKind === 'timetable')
        .flatMap((row) => row.targetId ?? [])
    )
    const timetableNames = new Map(timetables.map(({ id, name }) => [id, name]))
    const accesses = rows.map((row) => {
      const isGroup = row.targetKind === 'group'
      return {
        id: row.id,
        action: row.action,
        person: nameOf(row.personId),
        lentBy: nameOf(row.lentBy),
        targetKind: row.targetKind,
        targetPerson:
          THINGS.includes(row.targetKind ?? '') || isHidden(row) ? null : nameOf(row.targetId),
        targetGroup: isGroup ? (groupNames.get(row.targetId!) ?? null) : null,
        targetCourse: courseNames.get(row.targetId ?? '') ?? null,
        targetTimetable: timetableNames.get(row.targetId ?? '') ?? null,
        isRefused: row.isRefused,
        isChange: row.isChange,
        exportedRows: row.exportedRows,
        createdAt: asText(row.createdAt),
      }
    })
    return { accesses, next }
  }

  /**
   * What a person reads about their own account. It tells that someone else
   * acted, but neither who nor from where.
   */
  async own(personId: string, before?: string) {
    const query = SecurityEvent.query().where({ personId }).whereIn('kind', OWN_KINDS)
    const { rows, next } = await readPage(query, 'security_events', before)
    const events = rows.map(({ id, kind, actorId, address, userAgent, createdAt }) => {
      const isByOther = actorId !== null && actorId !== personId
      return {
        id,
        kind,
        isByOther,
        address: isByOther ? null : address,
        userAgent: isByOther ? null : userAgent,
        createdAt: asText(createdAt),
      }
    })
    return { events, next }
  }
}
