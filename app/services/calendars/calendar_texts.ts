import type { CalendarEvent } from '#services/calendars/icalendar'
import type { OwnSchedule, ShownLesson } from '#services/schedules'

type Kind = OwnSchedule['kind']

const listNames = (people: { firstName: string; lastName: string }[]) =>
  people.map(({ firstName, lastName }) => `${firstName} ${lastName}`).join(', ')

function titleOf(lesson: ShownLesson, kind: Kind) {
  const groups = lesson.groups.map(({ name }) => name).join(' et ')
  const title = [kind === 'teacher' ? groups : '', lesson.title ?? lesson.subject.name]
    .filter(Boolean)
    .join(', ')
  if (lesson.isCancelled) return `Annulé : ${title}`
  return lesson.isAway ? `En sortie : ${title}` : title
}

function notesOf(lesson: ShownLesson, kind: Kind) {
  const names = kind === 'pupil' ? listNames(lesson.teachers) : ''
  const isChanged = !lesson.isCancelled && !lesson.isAway
  return [
    names,
    lesson.note ?? '',
    lesson.isRoomPending ? 'Salle à confirmer' : '',
    isChanged && lesson.isExtra ? 'Cours ajouté' : '',
    isChanged && lesson.replacedTeachers.length > 0 ? 'Remplacement' : '',
    isChanged && lesson.planned ? 'Cours déplacé' : '',
    isChanged && lesson.hasOtherRooms && !lesson.isRoomPending && !lesson.isExtra
      ? 'Salle changée'
      : '',
  ].filter(Boolean)
}

/**
 * Says a lesson in a calendar. A cancelled one keeps its place, with the word in
 * front: many calendars hide it otherwise, and the person sees nothing.
 */
export function describeEvent(lesson: ShownLesson, kind: Kind): CalendarEvent {
  const { id, date, startMinute, endMinute, rooms } = lesson
  return {
    id,
    date,
    startMinute,
    endMinute,
    title: titleOf(lesson, kind),
    place: rooms.map(({ name }) => name).join(', '),
    notes: notesOf(lesson, kind),
    isFree: lesson.isCancelled || lesson.isAway,
  }
}

export const calendarName = ({ kind, firstName }: OwnSchedule) =>
  kind === 'teacher' ? 'Mes cours' : `Cours, ${firstName}`
