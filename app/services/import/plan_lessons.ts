import type { LessonWeeks } from '#models/lesson'
import DayGrid, { type Slot } from '#services/day_grid'
import type { PeopleIndex } from '#services/import/people_index'
import type { PlanDraft } from '#services/import/plan_draft'
import {
  describePerson,
  isWritable,
  type KnownRoom,
  LONGEST,
  type Place,
  type PlannedCourse,
  type Refusal,
  sortedWords,
  type StructurePlanner,
} from '#services/import/plan_structure'
import type { ImportRow, KnownPerson, Linked, Ref } from '#services/import/plan_types'
import {
  hasStaffNumber,
  plain,
  readClock,
  readList,
  readMinutes,
  readWeekday,
  readWeeks,
} from '#services/import/values'
import { MOST_LESSONS } from '#services/lesson_limit'

export const NEW_TIMETABLE = 'new:timetable'
const MOST_CHOICES = 20

interface Hours {
  weeks: LessonWeeks
  weekday: number
  startMinute: number
  endMinute: number
  slotCount: number
  countedMinutes: number
}

interface PlannedLesson {
  row: ImportRow
  label: string
  course: PlannedCourse
  hours: Hours
  teachers: Map<Ref, string>
  rooms: Map<Ref, string>

  /**
   * The school chose to leave a teacher out
   */
  isIncomplete: boolean
}

/**
 * - found: what the name means
 * - skipped: the school goes without it
 * - doubt: somebody has to answer first
 */
type Answer<Found> = { found: Found } | 'skipped' | 'doubt'

interface Question {
  key: string
  reason: string
  row: ImportRow
  label: string
  choices: Linked[]
  canCreate: boolean
}

interface People {
  readonly people: PeopleIndex
  readonly waitingTeachers: ReadonlyMap<string, string>
}

const sum = (slots: Slot[]) => slots.reduce((total, slot) => total + slot.countedMinutes, 0)

/**
 * "B 201" and "b201" are written alike
 */
const compact = (name: string) => plain(name).replaceAll(' ', '')

/**
 * What a file says of the lessons of a week. They all go to a new draft, as they
 * are: nothing is moved, and the conflicts are for the screen that builds it.
 */
export class LessonPlanner {
  private grid: DayGrid
  private lessons = new Map<string, PlannedLesson>()
  private teachers = new Map<string, Answer<KnownPerson>>()
  private rooms = new Map<string, Answer<KnownRoom>>()

  constructor(
    private draft: PlanDraft,
    private structure: StructurePlanner,
    private people: People
  ) {
    this.grid = new DayGrid(draft.state.slots)
  }

  read(rows: ImportRow[]) {
    for (const row of rows) this.readLesson(row)
  }

  /**
   * Once the courses are complete: a lesson without all their teachers has its
   * own.
   */
  add() {
    if (this.lessons.size === 0) return
    this.draft.add({
      subject: 'timetable',
      action: 'add',
      ref: NEW_TIMETABLE,
      label: 'Emploi du temps importé',
    })
    for (const {
      row,
      label,
      course,
      hours,
      teachers,
      rooms,
      isIncomplete,
    } of this.lessons.values()) {
      const expected = new Set([...(course.known?.teacherIds ?? []), ...course.teachers.keys()])
      const isPartial = teachers.size > 0 && expected.size > teachers.size
      const values = {
        courseRef: course.ref,
        ...hours,
        hasOwnTeachers: isIncomplete || isPartial,
        teachers: toList(teachers),
        rooms: toList(rooms),
      }
      this.draft.add({ subject: 'lesson', action: 'add', row, label, values })
    }
  }

  private readLesson(row: ImportRow) {
    const { draft, structure } = this
    const { teacher = '', rooms = '' } = row.values
    const { label, place, refusal } = structure.findTaught(row)
    const refuse = (...[reason, value]: Refusal) =>
      draft.refuse('lesson', row, label, reason, value)
    if (!draft.state.canBuild) return refuse('TIMETABLE_CLOSED')
    if (!place) return refuse(...refusal!)
    const hours = this.readHours(row)
    if (Array.isArray(hours)) return refuse(...hours)
    if (teacher.length > LONGEST.teacher || hasStaffNumber(teacher)) {
      return refuse('TEACHER_UNKNOWN', teacher.slice(0, LONGEST.teacher))
    }
    const names = readList(rooms)
    const wrong = names.find((name) => !isWritable(name, LONGEST.room))
    if (wrong) return refuse('ROOM_WRONG')

    const hold = (reason: string) =>
      draft.add({ subject: 'lesson', action: 'held', reason, row, label })
    const waiting = teacher && this.people.waitingTeachers.get(sortedWords(teacher))
    if (waiting) return hold(waiting)
    const who = plain(teacher) ? this.findTeacher(teacher, row) : null
    const where = names.map((name) => this.findRoom(name, row))
    if (who === 'doubt') return hold('TEACHER_IN_DOUBT')
    if (where.includes('doubt')) return hold('ROOM_IN_DOUBT')

    const person = who && who !== 'skipped' ? who.found : null
    const refused = person && structure.refuseTeacher(person, teacher)
    if (refused) return refuse(...refused)
    const found = where.flatMap((one) => (typeof one === 'string' ? [] : one.found))
    const problem = this.place(
      { row, label, place, hours, person, rooms: found },
      who === 'skipped'
    )
    if (problem) refuse(...problem)
  }

  /**
   * Adds a lesson, or completes the one that another line gives at the same hour.
   */
  private place(
    line: {
      row: ImportRow
      label: string
      place: Place
      hours: Hours
      person: KnownPerson | null
      rooms: KnownRoom[]
    },
    isIncomplete: boolean
  ): Refusal | null {
    const { row, place, hours, person, rooms } = line
    if (this.lessons.size >= MOST_LESSONS) return ['TOO_MANY_LESSONS']
    const course = this.structure.joinCourse(row, place, person ? [person] : [])
    if (!course) return ['COURSE_AMBIGUOUS']

    const { weeks, weekday, startMinute, slotCount } = hours
    const key = [course.ref, weeks, weekday, startMinute, slotCount].join(' ')
    const label = `${course.subject.name}, ${place.name}`
    const lesson = this.lessons.get(key) ?? {
      row,
      label,
      course,
      hours,
      teachers: new Map(),
      rooms: new Map(),
      isIncomplete: false,
    }
    lesson.isIncomplete ||= isIncomplete
    if (person) lesson.teachers.set(person.ref, describePerson(person))
    for (const { ref, name } of rooms) lesson.rooms.set(ref, name)
    this.lessons.set(key, lesson)
    return null
  }

  /**
   * The slots that a line takes, or why it cannot be placed
   */
  private readHours({ values }: ImportRow): Hours | Refusal {
    const { weekday: day = '', start = '', length = '', weeks: typedWeeks = '' } = values
    const { slots, usesWeeks } = this.draft.state
    if (slots.length === 0) return ['NO_HOURS']
    const weekday = readWeekday(day)
    if (weekday === null) return ['WEEKDAY_UNREADABLE', day]
    const startMinute = readClock(start)
    if (startMinute === null) return ['HOUR_UNREADABLE', start]
    const minutes = length ? readMinutes(length) : null
    if (length && minutes === null) return ['HOURS_UNREADABLE', length]
    const weeks = readWeeks(typedWeeks)
    if (weeks === null) return ['WEEKS_UNREADABLE', typedWeeks]
    if (weeks !== 'all' && !usesWeeks) return ['WEEKS_NOT_USED', typedWeeks]

    const taught = this.grid.slots.filter((slot) => slot.weekday === weekday)
    const first = taught.findIndex((slot) => slot.startMinute === startMinute)
    if (first < 0) return ['HOUR_OFF_GRID', `${day} ${start}`]
    const usual = minutes === null ? this.grid.stepsPerHour : 1
    for (let slotCount = usual; slotCount <= taught.length - first; slotCount++) {
      const endMinute = this.grid.endOf(weekday, startMinute, slotCount)
      if (endMinute === null) break
      const countedMinutes = sum(taught.slice(first, first + slotCount))
      const isRight = [null, countedMinutes, endMinute - startMinute].includes(minutes)
      if (isRight) return { weeks, weekday, startMinute, endMinute, slotCount, countedMinutes }
    }
    return ['LENGTH_OFF_GRID', length]
  }

  private findTeacher(name: string, row: ImportRow): Answer<KnownPerson> {
    const key = `doubt:teacher-name:${sortedWords(name)}`
    const known = this.teachers.get(key)
    if (known) return known
    const { people } = this.people
    const same = people.written(name).filter(({ isTeacher, isPupil }) => isTeacher && !isPupil)
    const answer = same.length === 1 ? { found: same[0] } : this.askTeacher(key, name, row, same)
    this.teachers.set(key, answer)
    return answer
  }

  private askTeacher(
    key: string,
    name: string,
    row: ImportRow,
    same: KnownPerson[]
  ): Answer<KnownPerson> {
    const reason = same.length > 0 ? 'TEACHER_AMBIGUOUS' : 'TEACHER_UNKNOWN'
    const close = same.length > 0 ? same : this.people.people.teachersLike(name)
    const choices = close.map((person) => ({ ref: person.ref, name: describePerson(person) }))
    const choice = this.ask({ key, reason, row, label: name, choices, canCreate: false })
    if (choice === null) return 'doubt'
    const found = close.find(({ ref }) => ref === choice)
    return found ? { found } : 'skipped'
  }

  private findRoom(name: string, row: ImportRow): Answer<KnownRoom> {
    const key = `doubt:room-name:${plain(name)}`
    const known = this.rooms.get(key)
    if (known) return known
    const same = this.structure.rooms.filter((room) => plain(room.name) === plain(name))
    const answer = same.length === 1 ? { found: same[0] } : this.askRoom(key, name, row, same)
    this.rooms.set(key, answer)
    return answer
  }

  /**
   * A room that nobody knows is only created when the school says so.
   */
  private askRoom(key: string, name: string, row: ImportRow, same: KnownRoom[]): Answer<KnownRoom> {
    const { sites } = this.draft.state
    const isUnknown = same.length === 0
    const close = isUnknown
      ? this.structure.rooms.filter((room) => compact(room.name) === compact(name))
      : same
    const nameSite = (id: string) => sites.find((site) => site.id === id)?.name
    const choices = close.map((room) => ({
      ref: room.ref,
      name: close.length > 1 ? `${room.name} (${nameSite(room.siteId)})` : room.name,
    }))
    const reason = isUnknown ? 'ROOM_UNKNOWN' : 'ROOM_AMBIGUOUS'
    const canCreate = isUnknown && sites.length === 1
    const choice = this.ask({ key, reason, row, label: name, choices, canCreate })
    if (choice === null) return 'doubt'
    if (choice === 'new') return { found: this.structure.addRoom(row, name.trim(), sites[0]) }
    const found = close.find(({ ref }) => ref === choice)
    return found ? { found } : 'skipped'
  }

  /**
   * Asks once for each name. Returns the answer, or null when there is none that
   * is still one of the choices.
   */
  private ask({ key, reason, row, label, choices: all, canCreate }: Question): string | null {
    const choices = all.slice(0, MOST_CHOICES)
    const answer = this.draft.decisionOn(key)
    const isChoice =
      answer === 'skip' ||
      (answer === 'new' && canCreate) ||
      choices.some(({ ref }) => ref === answer)
    const choice = isChoice ? answer : null
    const values = { choices, choice, canCreate }
    this.draft.add({ key, subject: 'lesson', action: 'doubt', reason, row, label, values })
    return choice
  }
}

const toList = (names: Map<Ref, string>): Linked[] =>
  [...names].map(([ref, name]) => ({ ref, name }))
