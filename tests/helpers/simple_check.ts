import type { Actor, BoardData, BoardLesson } from '#services/week_board/types'

const DAY = 1440
const NOON = 720
const MINUTES = Array.from({ length: DAY }, (_, minute) => minute)
const DAYS = [1, 2, 3, 4, 5]
const HALVES = [0, 1]

type Placed = BoardLesson & { placement: NonNullable<BoardLesson['placement']> }

const covers = ({ placement }: Placed, minute: number) =>
  placement.startMinute <= minute && minute < placement.endMinute

const sum = (lessons: Placed[]) =>
  lessons.reduce((total, { countedMinutes }) => total + countedMinutes, 0)

/**
 * The longest run of minutes without any lesson
 */
function longestFree(lessons: Placed[], from: number, to: number) {
  let longest = 0
  let run = 0
  for (const minute of MINUTES.slice(from, to)) {
    run = lessons.some((lesson) => covers(lesson, minute)) ? 0 : run + 1
    longest = Math.max(longest, run)
  }
  return longest
}

function checkActor(actor: Actor, own: Placed[], data: BoardData, codes: Set<string>) {
  const { rules, rooms } = data
  const onDay = (day: number) => own.filter(({ placement }) => placement.weekday === day)
  const half = ({ placement }: Placed) => (placement.startMinute < NOON ? 0 : 1)
  const limitOf = (kind: string) => {
    const audience = actor.kind === 'teacher' ? 'teacher' : 'class'
    const alike = rules.limits.filter((rule) => rule.audience === audience && rule.kind === kind)
    const exception = alike.find(({ targetId }) => targetId && actor.ids.includes(targetId))
    const value = (exception ?? alike.find(({ targetId }) => targetId === null))?.value
    return value ?? null
  }
  const exceeds = (kind: string, value: number) => {
    const most = limitOf(kind)
    if (most !== null && value > most) codes.add(kind)
  }

  for (const day of DAYS) {
    const lessons = onDay(day)
    if (MINUTES.some((minute) => lessons.filter((lesson) => covers(lesson, minute)).length > 1))
      codes.add(`${actor.kind}_busy`)
    for (const hours of rules.unavailabilities)
      if (hours.weekday === day && actor.ids.includes(hours.targetId))
        for (const minute of MINUTES.slice(hours.startMinute, hours.endMinute))
          if (lessons.some((lesson) => covers(lesson, minute))) codes.add('unavailable')
    if (actor.kind === 'room' || lessons.length === 0) continue

    const starts = lessons.map(({ placement }) => placement.startMinute)
    const ends = lessons.map(({ placement }) => placement.endMinute)
    exceeds('day_minutes', sum(lessons))
    for (const side of HALVES)
      exceeds('half_day_minutes', sum(lessons.filter((lesson) => half(lesson) === side)))
    exceeds('day_span', Math.max(...ends) - Math.min(...starts))
    exceeds('last_end', Math.max(...ends))
    const earliest = limitOf('first_start')
    if (earliest !== null && Math.min(...starts) < earliest) codes.add('first_start')
    const { lunch } = rules
    if (lunch && longestFree(lessons, lunch.startMinute, lunch.endMinute) < lunch.freeMinutes)
      codes.add('lunch')

    const siteOf = ({ roomIds }: Placed) => rooms.find(({ id }) => id === roomIds[0])?.siteId
    for (const first of lessons)
      for (const second of lessons) {
        const pause = second.placement.startMinute - first.placement.endMinute
        const isBetween = lessons.some(
          ({ placement }) =>
            placement.startMinute >= first.placement.endMinute &&
            placement.endMinute <= second.placement.startMinute
        )
        const sites = [siteOf(first), siteOf(second)]
        for (const travel of rules.travels)
          if (
            pause >= 0 &&
            !isBetween &&
            pause < travel.minutes &&
            sites.includes(travel.siteId) &&
            sites.includes(travel.otherSiteId)
          )
            codes.add('travel')
      }

    if (actor.kind === 'pupils')
      for (const { subjectId, dayLessons } of rules.subjectLimits)
        if (lessons.filter((lesson) => lesson.subjectId === subjectId).length > dayLessons!)
          codes.add('subject_day')
  }
  if (actor.kind === 'room') return

  const worked = DAYS.flatMap((day) =>
    HALVES.filter((side) => onDay(day).some((lesson) => half(lesson) === side))
  ).length
  exceeds('worked_half_days', worked)
  const least = limitOf('free_half_days')
  if (least !== null && worked > 0 && 10 - worked < least) codes.add('free_half_days')

  if (actor.kind !== 'pupils') return
  for (const { subjectId, otherSubjectId, kind } of rules.gaps)
    for (const first of own.filter((lesson) => lesson.subjectId === subjectId))
      for (const second of own.filter((lesson) => lesson.subjectId === otherSubjectId)) {
        if (first.id === second.id) continue
        const days = Math.abs(first.placement.weekday - second.placement.weekday)
        const isWrong = {
          half_day: days === 0 && half(first) === half(second),
          day: days === 0,
          two_days: days <= 1,
          before:
            first.placement.weekday * DAY + first.placement.startMinute >=
            second.placement.weekday * DAY + second.placement.startMinute,
          no_follow:
            days === 0 &&
            half(first) === half(second) &&
            data.slots
              .filter(({ weekday }) => weekday === first.placement.weekday)
              .filter(({ startMinute }) => startMinute >= first.placement.endMinute)
              .every(({ startMinute }) => startMinute >= second.placement.startMinute) &&
            second.placement.startMinute >= first.placement.endMinute,
        }[kind]
        if (isWrong) codes.add(`gap_${kind}`)
      }
}

/**
 * Finds what is wrong in a timetable, minute by minute and without any
 * shortcut. It shares nothing with the board that it is compared with. The days
 * are those of the tests: lunch is at noon, and each half-day has slots.
 */
export function checkSimply(data: BoardData) {
  const codes = new Set<string>()
  for (const week of [1, 2]) {
    const present = data.lessons.filter(
      (lesson): lesson is Placed => lesson.placement !== null && (lesson.placement.weeks & week) > 0
    )
    for (const actor of data.actors) {
      const own = present.filter(({ id }) => actor.lessonIds.includes(id))
      const rules = {
        ...data.rules,
        unavailabilities: data.rules.unavailabilities.filter(({ weeks }) => (weeks & week) > 0),
      }
      checkActor(actor, own, { ...data, rules }, codes)
    }
  }
  return [...codes].toSorted()
}
