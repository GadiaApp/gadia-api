import type { RealLesson } from '#services/schedules'

const nameOf = ({ firstName, lastName }: { firstName: string; lastName: string }) =>
  `${firstName} ${lastName}`

/**
 * A lesson as everybody who passes by can read it. A group whose name would tell
 * something of its pupils is null.
 */
export function describePublicly(one: RealLesson, showsTeachers: boolean) {
  return {
    id: one.id,
    startMinute: one.startMinute,
    endMinute: one.endMinute,
    subject: one.title ?? one.subject.name,
    subjectCode: one.subject.shortName,
    colour: one.subject.colour,
    groups: one.groups.map(({ id, name }) => (one.hiddenGroupIds.includes(id) ? null : name)),
    isCancelled: one.isCancelled,
    teachers: showsTeachers ? one.teachers.map(nameOf) : [],
    isSubstituted: one.replacedTeachers.length > 0,
    changedAt: one.changedAt,
  }
}
