import vine from '@vinejs/vine'
import { CONFLICT_CODES } from '#models/conflict_agreement'
import { LESSON_WEEKS } from '#models/lesson'
import { LINK_KINDS } from '#models/lesson_link'
import { INSIDE_STARTS } from '#models/school_year'
import { WEEK_LETTERS } from '#models/week_kind'
import { day } from '#validators/day'
import { STEPS_PER_HOUR } from '#services/lesson_hours'
import { line } from '#validators/people'

const MINUTES_PER_DAY = 1440
const SLOTS_PER_DAY = 20

const id = () => vine.string().uuid().toLowerCase()
const params = () => vine.object({ id: id() })
const version = () => vine.number().withoutDecimals().min(1)
const flag = () => vine.boolean({ strict: true })
const minutes = (least: number) => vine.number().withoutDecimals().range([least, MINUTES_PER_DAY])
const slotCount = () =>
  vine
    .number()
    .withoutDecimals()
    .range([1, SLOTS_PER_DAY * Math.max(...STEPS_PER_HOUR)])

/**
 * "acceptsUnplaced" takes off the grid the lessons that no longer fit.
 */
export const slotsValidator = vine.create({
  params: params(),
  version: version(),
  slots: vine
    .array(
      vine.object({
        weekday: vine.number().withoutDecimals().range([1, 7]),
        startMinute: minutes(0),
        endMinute: minutes(0),
        countedMinutes: minutes(1),
        hasBreakAfter: flag(),
        hasRecessAfter: flag(),
        canStartInside: flag().optional(),
      })
    )
    .maxLength(7 * SLOTS_PER_DAY),
  stepsPerHour: vine.enum(STEPS_PER_HOUR).optional(),
  insideStarts: vine.enum(INSIDE_STARTS).optional(),
  acceptsUnplaced: flag().optional(),
})

export const weeksValidator = vine.create({
  params: params(),
  version: version(),
  weeks: vine
    .array(vine.object({ monday: day(), kind: vine.enum(WEEK_LETTERS) }))
    .distinct('monday')
    .maxLength(100),
})

export const newTimetableValidator = vine.create({
  params: params(),
  name: line(100),
  startsOn: day().optional(),
  endsOn: day().optional(),
  fromId: id().optional(),
  keepsPlaces: flag().optional(),
})

export const timetableChangeValidator = vine.create({
  params: params(),
  version: version(),
  name: line(100).optional(),
  startsOn: day().optional(),
  endsOn: day().optional(),
})

/**
 * The same lessons for each of the courses, added to theirs or instead of them
 */
export const newLessonsValidator = vine.create({
  params: params(),
  courseIds: vine.array(id()).distinct().minLength(1).maxLength(200),
  lessons: vine
    .array(
      vine.object({
        count: vine.number().withoutDecimals().range([1, 10]),
        slotCount: slotCount(),
        countedMinutes: minutes(1),
        weeks: vine.enum(LESSON_WEEKS),
        roomTypeId: id().nullable().optional(),
        canCrossRecess: flag().optional(),
        needsRoom: flag().optional(),
        isRoomPending: flag().optional(),
      })
    )
    .minLength(1)
    .maxLength(10),
  isReplacing: flag().optional(),
})

export const lessonChangeValidator = vine.create({
  params: params(),
  version: version(),
  slotCount: slotCount().optional(),
  countedMinutes: minutes(1).optional(),
  weeks: vine.enum(LESSON_WEEKS).optional(),
  isLocked: flag().optional(),
  roomTypeId: id().nullable().optional(),
  canCrossRecess: flag().optional(),
  needsRoom: flag().optional(),
  isRoomPending: flag().optional(),
  teacherIds: vine.array(id()).distinct().maxLength(20).nullable().optional(),
  groupIds: vine.array(id()).distinct().minLength(1).maxLength(50).nullable().optional(),
  roomIds: vine.array(id()).distinct().maxLength(20).optional(),
})

export const lessonListValidator = vine.create({
  params: params(),
  ids: vine.array(id()).distinct().minLength(1).maxLength(1000),
})

/**
 * "week" is needed for a lesson every other week, and refused for the others.
 */
export const movesValidator = vine.create({
  params: params(),
  moves: vine
    .array(
      vine.object({
        id: id(),
        version: version(),
        place: vine
          .object({
            weekday: vine.number().withoutDecimals().range([1, 7]),
            startMinute: minutes(0),
            week: vine.enum(WEEK_LETTERS).optional(),
          })
          .nullable(),
        roomIds: vine.array(id()).distinct().maxLength(20).optional(),
      })
    )
    .distinct('id')
    .minLength(1)
    .maxLength(1000),
})

export const placeValidator = vine.create({
  params: params(),
  weekday: vine.number().withoutDecimals().range([1, 7]),
  startMinute: minutes(0),
  week: vine.enum(WEEK_LETTERS).optional(),
})

export const linkValidator = vine.create({
  params: params(),
  kind: vine.enum(LINK_KINDS),
  isRequired: flag(),
  lessonIds: vine.array(id()).distinct().minLength(2).maxLength(20),
})

/**
 * "digest" comes from the check that the person has just read.
 */
export const publicationValidator = vine.create({
  params: params(),
  digest: vine.string().fixedLength(64),
  isUrgent: vine.boolean().optional(),
})

export const agreementsValidator = vine.create({
  params: params(),
  conflicts: vine
    .array(
      vine.object({
        code: vine.enum(CONFLICT_CODES),
        targetId: id().nullable(),
        lessonIds: vine.array(id()).distinct().fixedLength(2),
      })
    )
    .minLength(1)
    .maxLength(500),
})
