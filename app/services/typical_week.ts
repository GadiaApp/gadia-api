import db from '@adonisjs/lucid/services/db'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Occurrence from '#models/occurrence'
import Person from '#models/person'
import Room from '#models/room'
import Timetable from '#models/timetable'
import { activeOn, dayWithin } from '#services/calendar'
import { isShown } from '#services/former_lessons'
import { byLabel, byName, describeName } from '#services/names'
import { loadVersions } from '#services/occurrences/load'
import type { TypicalLesson } from '#services/occurrences/plan'
import { readSlots } from '#services/school_hours'
import type { ScheduleOwner } from '#services/schedules'

type Owner = Exclude<ScheduleOwner, { kind: 'school' }>

/**
 * Finds the published timetable of a day, or else the next one, or the last one. A family only knows
 * it once one of its lessons is shown: what is published in the evening waits for the morning.
 */
async function findTimetable(day: string, isFamily: boolean) {
  const published = await Timetable.query().where('state', 'published').orderBy('startsOn')
  const known = []
  for (const one of published) {
    const shown = isFamily
      ? await Occurrence.query().where('timetableId', one.id).where(isShown).first()
      : one
    if (shown) known.push(one)
  }
  return known.find(({ endsOn }) => day <= endsOn) ?? known.at(-1) ?? null
}

/**
 * The groups whose lessons are read: those of the pupil, or a class with the groups of its pupils.
 */
async function groupsOf(owner: Owner, day: string) {
  if (owner.kind === 'pupil') {
    const own = await activeOn(Enrolment.query().where('pupilId', owner.id), owner.groupsOn ?? day)
    return own.map(({ groupId }) => groupId)
  }
  if (owner.kind !== 'group') return []
  const group = await Group.find(owner.id)
  if (group?.kind !== 'class') return [owner.id]
  const pupils = await activeOn(Enrolment.query().where('groupId', owner.id), day)
  const others = await activeOn(
    Enrolment.query().whereIn(
      'pupilId',
      pupils.map(({ pupilId }) => pupilId)
    ),
    day
  )
  return [owner.id, ...others.map(({ groupId }) => groupId)]
}

async function keepOwn(lessons: TypicalLesson[], owner: Owner, day: string) {
  if (owner.kind === 'teacher')
    return lessons.filter((one) => one.teachersOn(day).includes(owner.id))
  if (owner.kind === 'room')
    return lessons.filter((one) => !one.isRoomPending && one.roomIds.includes(owner.id))
  const groupIds = new Set(await groupsOf(owner, day))
  return lessons.filter((one) => one.groupIds.some((id) => groupIds.has(id)))
}

const pick = <Row extends { id: string }>(rows: Row[], ids: string[]) =>
  rows.filter(({ id }) => ids.includes(id))

async function describeWeek(timetable: Timetable, owner: Owner, today: string) {
  const { startsOn, endsOn, schoolYearId } = timetable
  const day = dayWithin(timetable, today)
  const [version] = await loadVersions([timetable], db.connection())
  const own = await keepOwn(version.lessons, owner, day)
  const all = (read: (one: TypicalLesson) => string[]) => [...new Set(own.flatMap(read))]
  const courses = await Course.query()
    .whereIn(
      'id',
      all((one) => [one.courseId])
    )
    .preload('subject')
  const subjectOf = new Map(courses.map(({ id, subject }) => [id, subject]))
  const groups = await Group.query().whereIn(
    'id',
    all((one) => one.groupIds)
  )
  const teachers = await Person.query().whereIn(
    'id',
    all((one) => one.teachersOn(day))
  )
  const rooms = await Room.query().whereIn(
    'id',
    all((one) => one.roomIds)
  )
  const { slots } = await readSlots(schoolYearId)
  return {
    period: { startsOn, endsOn },
    slots: slots.map(({ weekday, startMinute, endMinute }) => ({
      weekday,
      startMinute,
      endMinute,
    })),
    lessons: own
      .map((one) => {
        const { id, name, shortName, colour, isGeneric } = subjectOf.get(one.courseId)!
        return {
          id: one.id,
          weekday: one.weekday,
          startMinute: one.startMinute,
          endMinute: one.endMinute,
          week: one.week,
          subject: { id, name, shortName, colour, isGeneric },
          groups: pick(groups, one.groupIds)
            .map((group) => ({ id: group.id, kind: group.kind, name: group.name }))
            .sort(byLabel),
          teachers: pick(teachers, one.teachersOn(day)).map(describeName).sort(byName),
          rooms: one.isRoomPending
            ? []
            : pick(rooms, one.roomIds)
                .map((room) => ({ id: room.id, name: room.name }))
                .sort(byLabel),
          isRoomPending: one.isRoomPending,
        }
      })
      .sort((one, other) => one.weekday - other.weekday || one.startMinute - other.startMinute),
  }
}

/**
 * Reads the usual week of somebody, without the changes of any day: what a school prints at the
 * start of the year. "week" is only given to a lesson that takes place every other week, and
 * "period" is null before anything is published.
 */
export async function readTypicalWeek(owner: Owner, today: string) {
  const isFamily = owner.kind === 'pupil' && owner.isFamily
  const timetable = await findTimetable(today, isFamily)
  const week = timetable && (await describeWeek(timetable, owner, today))
  return {
    period: week?.period ?? null,
    slots: week?.slots ?? [],
    lessons: week?.lessons ?? [],
  }
}
