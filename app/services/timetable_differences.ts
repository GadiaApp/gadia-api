import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import Enrolment from '#models/enrolment'
import { activeOn } from '#services/calendar'
import { loadVersions } from '#services/occurrences/load'
import type { TypicalLesson } from '#services/occurrences/plan'

interface Period {
  id: string
  startsOn: string
  endsOn: string
}

const placeOf = ({ weekday, startMinute, endMinute, week, roomIds }: TypicalLesson) => ({
  weekday,
  startMinute,
  endMinute,
  week,
  roomIds: roomIds.toSorted(),
})

const timeOf = ({ weekday, startMinute, endMinute, week }: TypicalLesson) =>
  [weekday, startMinute, endMinute, week].join(' ')

const contentOf = ({ roomIds, groupIds, teachersOn }: TypicalLesson, day: string) =>
  [roomIds, groupIds, teachersOn(day)].map((ids) => ids.toSorted().join(' ')).join('/')

function compare(former: TypicalLesson | null, next: TypicalLesson | null, day: string) {
  if (!former) return 'added' as const
  if (!next) return 'removed' as const
  if (timeOf(former) !== timeOf(next)) return 'moved' as const
  return contentOf(former, day) === contentOf(next, day) ? null : ('changed' as const)
}

/**
 * Compares the typical week of a draft with the one that it replaces, as they are
 * on its first day, and counts the pupils and the teachers who see a difference.
 */
export async function compareTimetables(
  former: Period,
  draft: Period,
  client: QueryClientContract
) {
  const [{ lessons: before }, { lessons: after }] = await loadVersions([former, draft], client)
  const day = draft.startsOn
  const known = new Map(before.map((lesson) => [lesson.originId, lesson]))
  const next = new Map(after.map((lesson) => [lesson.originId, lesson]))
  const pairs = [...new Set([...known.keys(), ...next.keys()])].sort().flatMap((originId) => {
    const pair = { former: known.get(originId) ?? null, next: next.get(originId) ?? null }
    const kind = compare(pair.former, pair.next, day)
    return kind ? [{ ...pair, kind }] : []
  })
  const touched = pairs.flatMap((pair) => [pair.former, pair.next]).filter((one) => one !== null)
  const groupIds = [...new Set(touched.flatMap((one) => one.groupIds))]
  const enrolments = await activeOn(Enrolment.query({ client }).whereIn('groupId', groupIds), day)
  return {
    lessons: pairs.map(({ kind, former: old, next: fresh }) => ({
      kind,
      courseId: (fresh ?? old)!.courseId,
      groupIds: (fresh ?? old)!.groupIds.toSorted(),
      before: old && placeOf(old),
      after: fresh && placeOf(fresh),
    })),
    pupilCount: new Set(enrolments.map(({ pupilId }) => pupilId)).size,
    teacherCount: new Set(touched.flatMap((one) => one.teachersOn(day))).size,
  }
}
