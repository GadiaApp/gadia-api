import { DateTime } from 'luxon'
import type { Actor } from '#services/week_board/types'

interface Period {
  startsOn: string
  endsOn: string
}

/**
 * A pupil in a group, or a teacher in a course. Without a last day, it goes on
 * until the end of the year.
 */
export interface DatedLink {
  ownerId: string
  linkedId: string
  startsOn: string
  endsOn: string | null
}

export interface LessonPeople {
  id: string
  courseId: string
  groupIds: string[]
  roomIds: string[]

  /**
   * Null when every teacher of the course gives the lesson
   */
  teacherIds: string[] | null
}

const dayAfter = (day: string) =>
  DateTime.fromISO(day, { zone: 'utc' }).plus({ days: 1 }).toISODate()!

function groupBy<Item>(items: Item[], keyOf: (item: Item) => string) {
  const groups = new Map<string, Item[]>()
  for (const item of items) {
    const known = groups.get(keyOf(item))
    if (known) known.push(item)
    else groups.set(keyOf(item), [item])
  }
  return groups
}

/**
 * Lists what somebody is linked to, once for each different situation of the
 * period. The first day of a link, and the one after its end, start a new one.
 */
export function listSituations(links: DatedLink[], { startsOn, endsOn }: Period): string[][] {
  const present = links.filter(
    (link) => link.startsOn <= endsOn && (link.endsOn === null || link.endsOn >= startsOn)
  )
  const starts = new Set([startsOn])
  for (const link of present) {
    if (link.startsOn > startsOn) starts.add(link.startsOn)
    if (link.endsOn !== null && link.endsOn < endsOn) starts.add(dayAfter(link.endsOn))
  }
  const situations = [...starts].map((day) => {
    const current = present.filter(
      (link) => link.startsOn <= day && (link.endsOn === null || link.endsOn >= day)
    )
    return [...new Set(current.map(({ linkedId }) => linkedId))].toSorted()
  })
  return [...new Map(situations.map((ids) => [ids.join(' '), ids])).values()]
}

/**
 * Finds everybody who cannot be in two lessons at once. The lessons of an empty
 * group are kept apart too: its pupils will come.
 */
export function listActors(
  period: Period,
  lessons: LessonPeople[],
  { enrolments, teachings }: { enrolments: DatedLink[]; teachings: DatedLink[] }
): Actor[] {
  const actors = new Map<string, Actor>()
  const add = (kind: Actor['kind'], ids: string[], concerned: LessonPeople[]) => {
    if (concerned.length === 0) return
    const lessonIds = concerned.map(({ id }) => id)
    const key = [kind, ...ids, ...(kind === 'teacher' ? lessonIds : [])].join(' ')
    actors.set(key, { kind, ids, lessonIds })
  }

  const groupSets = new Map<string, string[]>()
  const addGroups = (ids: string[]) => groupSets.set(ids.join(' '), ids)
  for (const id of new Set(lessons.flatMap(({ groupIds }) => groupIds))) addGroups([id])
  for (const links of groupBy(enrolments, ({ ownerId }) => ownerId).values())
    for (const ids of listSituations(links, period)) addGroups(ids)
  for (const ids of groupSets.values()) {
    const known = new Set(ids)
    add(
      'pupils',
      ids,
      lessons.filter(({ groupIds }) => groupIds.some((id) => known.has(id)))
    )
  }

  for (const [teacherId, links] of groupBy(teachings, ({ ownerId }) => ownerId)) {
    for (const courseIds of listSituations(links, period)) {
      const known = new Set(courseIds)
      const isGiven = ({ courseId, teacherIds }: LessonPeople) =>
        known.has(courseId) && (teacherIds?.includes(teacherId) ?? true)
      add('teacher', [teacherId], lessons.filter(isGiven))
    }
  }

  for (const roomId of new Set(lessons.flatMap(({ roomIds }) => roomIds)))
    add(
      'room',
      [roomId],
      lessons.filter(({ roomIds }) => roomIds.includes(roomId))
    )
  return [...actors.values()]
}
