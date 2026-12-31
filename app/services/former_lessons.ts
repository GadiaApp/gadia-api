import { DateTime } from 'luxon'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import FormerOccurrence from '#models/former_occurrence'
import Group from '#models/group'
import Occurrence from '#models/occurrence'
import Person from '#models/person'
import Room from '#models/room'
import Subject from '#models/subject'
import { isRoomOpen, roomTypeOf, withRoomChoice } from '#services/day_changes/room_types'
import { byLabel, byName, describeName } from '#services/names'

type Lessons = ModelQueryBuilderContract<typeof Occurrence>

/**
 * Leaves out what the families only see the next morning.
 */
export const isShown = (query: Lessons) =>
  query.whereNull('shownAt').orWhere('shownAt', '<=', DateTime.now().toJSDate())

const OF_PUPIL = `exists (select from enrolments e
  where e.pupil_id = ? and e.group_id = any(former_occurrences.group_ids)
    and e.starts_on <= former_occurrences.held_on
    and (e.ends_on is null or e.ends_on >= former_occurrences.held_on))`

type Former = ModelQueryBuilderContract<typeof FormerOccurrence>

/**
 * Reads what a family still sees of the lessons that were changed or removed
 * since the evening.
 */
export async function readFormer({ id }: { id: string }, keep: (query: Former) => unknown) {
  const query = FormerOccurrence.query()
    .where('shownAt', '>', DateTime.now().toJSDate())
    .whereRaw(OF_PUPIL, [id])
  keep(query)
  const rows = await query
  if (rows.length === 0) return []
  const all = (name: 'groupIds' | 'roomIds' | 'teacherIds' | 'replacedTeacherIds') =>
    rows.flatMap((row) => row[name])
  const current = await Occurrence.query()
    .whereIn(
      'id',
      rows.map(({ occurrenceId }) => occurrenceId)
    )
    .preload('lesson', withRoomChoice)
  const types = new Map(current.map((one) => [one.id, roomTypeOf(one)?.name]))
  const open = new Set(current.filter(isRoomOpen).map((one) => one.id))
  const notes = new Map(current.map(({ id: lessonId, note }) => [lessonId, note]))
  const people = await Person.query().whereIn('id', [
    ...all('teacherIds'),
    ...all('replacedTeacherIds'),
  ])
  const groups = await Group.query().whereIn('id', all('groupIds'))
  const rooms = await Room.query().whereIn('id', all('roomIds'))
  const subjects = await Subject.query().whereIn(
    'id',
    rows.map(({ subjectId }) => subjectId)
  )
  const namesOf = (ids: string[]) =>
    people
      .filter((person) => ids.includes(person.id))
      .map(describeName)
      .sort(byName)
  return rows.flatMap((row) => {
    const subject = subjects.find((one) => one.id === row.subjectId)
    if (!subject) return []
    const { name, shortName, colour, isGeneric } = subject
    return [
      {
        id: row.occurrenceId,
        date: row.heldOn,
        startMinute: row.startMinute,
        endMinute: row.endMinute,
        isCancelled: row.isCancelled,
        hasOtherTeachers: row.hasOwnTeachers,
        hasOtherRooms: row.hasOwnRooms && !open.has(row.occurrenceId),
        roomType: types.get(row.occurrenceId) ?? null,
        isRoomOpen: open.has(row.occurrenceId),
        planned: row.isMoved
          ? {
              date: row.plannedOn,
              startMinute: row.plannedStartMinute,
              endMinute: row.plannedEndMinute,
            }
          : null,
        subject: { id: subject.id, name, shortName, colour, isGeneric },
        groups: groups
          .filter((group) => row.groupIds.includes(group.id))
          .map((group) => ({ id: group.id, kind: group.kind, name: group.name }))
          .sort(byLabel),
        teachers: namesOf(row.teacherIds),
        replacedTeachers: namesOf(row.replacedTeacherIds),
        rooms: rooms
          .filter((room) => !row.isRoomPending && row.roomIds.includes(room.id))
          .map((room) => ({ id: room.id, name: room.name }))
          .sort(byLabel),
        isRoomPending: row.isRoomPending,
        isExtra: row.isExtra,
        title: row.title,

        /**
         * A word shows at once, whatever else waits for the next morning
         */
        note: notes.get(row.occurrenceId) ?? null,
        isReplaced: false,
        isAway: false,
      },
    ]
  })
}
