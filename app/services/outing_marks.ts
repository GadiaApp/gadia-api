import { DateTime } from 'luxon'
import Enrolment from '#models/enrolment'
import GroupAbsence from '#models/group_absence'
import { covers } from '#services/day_changes/period'

interface Owner {
  kind: 'pupil' | 'group' | 'teacher' | 'room' | 'school'
  id?: string
  isFamily?: boolean
}

interface Marked {
  date: string
  startMinute: number
  endMinute: number
  isAway: boolean
}

/**
 * Marks the lessons that go on without a pupil or a class that is out.
 */
export async function markAway<Lesson extends Marked>(
  owner: Owner,
  lessons: Lesson[]
): Promise<Lesson[]> {
  const isConcerned = owner.kind === 'pupil' || owner.kind === 'group'
  if (!isConcerned || !owner.id || lessons.length === 0) return lessons
  const days = lessons.map(({ date }) => date).sort()
  const query = GroupAbsence.query()
    .where('startsOn', '<=', days.at(-1)!)
    .where('endsOn', '>=', days[0])
  if (owner.isFamily) {
    const now = DateTime.now().toJSDate()
    query.where((shown) => shown.whereNull('shownAt').orWhere('shownAt', '<=', now))
    query.where((seen) => seen.whereNull('seenUntil').orWhere('seenUntil', '>', now))
  } else query.whereNull('seenUntil')
  const absences = await query
  if (absences.length === 0) return lessons
  const enrolments =
    owner.kind === 'pupil' ? await Enrolment.query().where('pupilId', owner.id) : []
  const isIn = (groupId: string, day: string) =>
    owner.kind === 'group'
      ? groupId === owner.id
      : enrolments.some(
          (one) =>
            one.groupId === groupId &&
            one.startsOn <= day &&
            (one.endsOn === null || one.endsOn >= day)
        )
  return lessons.map((lesson) => {
    const { date: heldOn, startMinute, endMinute } = lesson
    const isAway = absences.some(
      (one) => isIn(one.groupId, heldOn) && covers(one, { heldOn, startMinute, endMinute })
    )
    return { ...lesson, isAway }
  })
}
