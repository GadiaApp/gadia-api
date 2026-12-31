import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import {
  LessonBegun,
  LessonCancelled,
  LessonClash,
  LessonNotFound,
  RoomTypeRefused,
} from '#exceptions/day_exceptions'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import Occurrence from '#models/occurrence'
import Room from '#models/room'
import { schoolTime } from '#services/calendar'
import type { Repeated, SkippedReason } from '#services/day_changes/lesson_changes'
import { usedGrants } from '#services/day_changes/reach'
import { roomTypeOf, withRoomChoice } from '#services/day_changes/room_types'
import DaySnapshot from '#services/day_changes/snapshot'
import { byLabel } from '#services/names'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { lockRow } from '#services/structure_change'

export interface RoomChoice {
  id: string
  version: number

  /**
   * Null to give the room back. The one that the timetable keeps for the lesson is then kept again.
   */
  roomId: string | null

  /**
   * The same lesson of the next weeks takes this room too, until this day
   */
  until?: string
}

const isOver = ({ heldOn, endMinute }: Occurrence) => {
  const { day, minute } = schoolTime()
  return heldOn < day || (heldOn === day && endMinute <= minute)
}

const isFree = (snapshot: DaySnapshot, roomId: string, lesson: Occurrence) => {
  const { id, heldOn, startMinute, endMinute } = lesson
  const moment = { heldOn, startMinute, endMinute }
  const candidate = { ...moment, teacherIds: [], groupIds: [], roomIds: [roomId] }
  return snapshot.check(candidate, [id]).length === 0
}

const findRooms = (roomTypeId: string, client: QueryClientContract) =>
  Room.query({ client })
    .where('isActive', true)
    .whereHas('types', (type) => type.where('room_types.id', roomTypeId))

const load = (lesson: Occurrence) =>
  lesson.load((loader) =>
    loader
      .load('teachers')
      .load('rooms', (rooms) => rooms.preload('types'))
      .load('lesson', withRoomChoice)
  )

/**
 * The room that the timetable keeps for a lesson, until somebody confirms it or takes another one
 */
const keptRoomOf = ({ lesson }: Occurrence) =>
  lesson.isRoomPending ? (lesson.rooms.at(0)?.id ?? null) : null

/**
 * The type that the teacher chooses from. Null when the timetable gives a room, or when the school
 * has decided on one of another kind, or keeps one itself that day without telling anybody.
 */
function openTypeOf(lesson: Occurrence) {
  const type = roomTypeOf(lesson)
  const isKept = lesson.hasOwnRooms && lesson.isRoomPending && lesson.rooms.length > 0
  const isUsual = lesson.rooms.every(({ types }) => types.some(({ id }) => id === type?.id))
  return type && isUsual && !isKept ? type : null
}

function grantsOn(lesson: Occurrence, rights: Rights): Grant[] {
  const isGiven = ({ personId }: Grant) => lesson.teachers.some(({ id }) => id === personId)
  return rights.of('lesson.room').filter(isGiven)
}

/**
 * Lists the rooms that a teacher can take for a lesson that only asks for a type of room.
 */
export async function readRoomChoice(id: string, rights: Rights, client: QueryClientContract) {
  const lesson = await Occurrence.find(id, { client })
  if (!lesson) throw new LessonNotFound()
  await load(lesson)
  if (grantsOn(lesson, rights).length === 0) throw new LessonNotFound()
  const type = openTypeOf(lesson)
  if (!type) throw new RoomTypeRefused()
  const { schoolYearId, heldOn, version } = lesson
  const snapshot = await DaySnapshot.load(schoolYearId, { from: heldOn, to: heldOn }, client)
  const rooms = await findRooms(type.id, client)
  return {
    version,
    roomType: type.name,
    roomId: lesson.isRoomPending ? null : (lesson.rooms.at(0)?.id ?? null),

    /**
     * Kept for this lesson, and only confirmed once the teacher says so
     */
    keptRoomId: lesson.isRoomPending ? (lesson.rooms.at(0)?.id ?? null) : null,
    rooms: rooms
      .filter((room) => isFree(snapshot, room.id, lesson))
      .map((room) => ({ id: room.id, name: room.name, capacity: room.capacity }))
      .sort(byLabel),
  }
}

async function write(lesson: Occurrence, roomId: string | null, trx: TransactionClientContract) {
  const isRoomPending = roomId === null && lesson.lesson.isRoomPending
  const { version } = lesson
  lesson.merge({ hasOwnRooms: roomId !== null, isRoomPending, version: version + 1 })
  await lesson.save()
  const shownId = roomId ?? keptRoomOf(lesson)
  await lesson.related('rooms').sync(shownId ? [shownId] : [], true, trx)
}

/**
 * The same lesson of the next weeks. A week where the room is taken stays as it was, and is told.
 */
async function findNext(lesson: Occurrence, until: string, trx: TransactionClientContract) {
  const { originId, schoolYearId, plannedOn } = lesson
  const next = await Occurrence.query({ client: trx })
    .where({ originId, schoolYearId, isCancelled: false })
    .where('plannedOn', '>', plannedOn)
    .where('plannedOn', '<=', until)
    .orderBy('plannedOn')
    .forUpdate()
  for (const one of next) await load(one)
  return next.filter((one) => !isOver(one))
}

/**
 * Says in which room of the planned type a lesson takes place. The timetable never told of one, so
 * nothing has changed for anybody: it shows at once, and sends no alert.
 */
export async function chooseRoom(
  { id, version, roomId, until }: RoomChoice,
  rights: Rights,
  trx: TransactionClientContract
): Promise<{ result: Repeated; changed: string[]; grants: Grant[] }> {
  const seen = await Occurrence.find(id, { client: trx })
  if (!seen) throw new LessonNotFound()
  await lockOpenYear(seen.schoolYearId, trx)
  const lesson = await lockRow(Occurrence, id, trx)
  await load(lesson)
  const grants = grantsOn(lesson, rights)
  if (grants.length === 0) throw new LessonNotFound()
  if (lesson.version !== version) throw new ChangedMeanwhile()
  if (lesson.isCancelled) throw new LessonCancelled()
  if (isOver(lesson)) throw new LessonBegun()
  const type = openTypeOf(lesson)
  const rooms = type ? await findRooms(type.id, trx) : []
  if (!type || (roomId && !rooms.some((room) => room.id === roomId))) throw new RoomTypeRefused()

  const next = until ? await findNext(lesson, until, trx) : []
  const days = [lesson, ...next].map(({ heldOn }) => heldOn).toSorted()
  const period = { from: days[0], to: days.at(-1)! }
  const snapshot = await DaySnapshot.load(lesson.schoolYearId, period, trx)
  const isTaken = (one: Occurrence) => {
    const wanted = roomId ?? keptRoomOf(one)
    return wanted !== null && !isFree(snapshot, wanted, one)
  }
  if (isTaken(lesson)) throw new LessonClash(['room_busy'])
  await write(lesson, roomId, trx)

  const reasonOf = (one: Occurrence): SkippedReason | null => {
    if (grantsOn(one, rights).length === 0) return 'refused'
    if (openTypeOf(one)?.id !== type.id) return 'changed'
    return isTaken(one) ? 'taken' : null
  }
  const skipped: Repeated['skipped'] = []
  const changed = [lesson.id]
  for (const one of next) {
    const reason = reasonOf(one)
    if (reason) {
      skipped.push({ day: one.heldOn, reason })
      continue
    }
    await write(one, roomId, trx)
    changed.push(one.id)
  }
  return { result: { changed: changed.length, skipped }, changed, grants: usedGrants(grants) }
}
