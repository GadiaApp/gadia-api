import vine from '@vinejs/vine'
import { day } from '#validators/day'
import { line, personId } from '#validators/people'

const id = () => vine.string().uuid().toLowerCase()
const params = () => vine.object({ id: id() })
const pupilIds = () => vine.array(personId()).distinct().minLength(1).maxLength(200)

export const newGroupValidator = vine.create({
  params: params(),
  kind: vine.enum(['class', 'group'] as const),
  name: line(50),
  levelId: id().nullable(),
})

export const groupChangeValidator = vine.create({
  params: params(),
  name: line(50).optional(),
  levelId: id().nullable().optional(),
  isHiddenOnDisplays: vine.boolean({ strict: true }).optional(),
  plannedSize: vine
    .number({ strict: true })
    .withoutDecimals()
    .range([1, 1000])
    .nullable()
    .optional(),
})

export const headTeachersValidator = vine.create({
  params: params(),
  teacherIds: vine.array(personId()).distinct().maxLength(10),
})

export const subjectTeachersValidator = vine.create({
  params: params(),
  teacherIds: vine.array(personId()).distinct().maxLength(200),
})

/**
 * Without dates, somebody teaches during the whole year.
 */
const course = () => ({
  subjectId: id(),
  groupIds: vine.array(id()).distinct().maxLength(50),
  weeklyMinutes: vine.number().withoutDecimals().range([1, 3000]).nullable().optional(),
  sharesHours: vine.boolean({ strict: true }).optional(),
  teachers: vine
    .array(
      vine.object({
        id: id().optional(),
        teacherId: personId(),
        startsOn: day().optional(),
        endsOn: day().nullable().optional(),
        weeklyMinutes: vine.number().withoutDecimals().range([1, 3000]).nullable().optional(),
      })
    )
    .distinct('id')
    .maxLength(50),
})

export const newCourseValidator = vine.create({ params: params(), ...course() })
export const courseChangeValidator = vine.create({
  params: params(),
  version: vine.number().withoutDecimals().min(1),
  ...course(),
})

/**
 * One duration for each subject of each level
 */
export const levelHoursValidator = vine.create({
  params: params(),
  hours: vine
    .array(
      vine.object({
        subjectId: id(),
        levelId: id(),
        weeklyMinutes: vine.number().withoutDecimals().range([1, 3000]).nullable(),
      })
    )
    .distinct(['subjectId', 'levelId'])
    .minLength(1)
    .maxLength(500),
})

export const teacherSearchValidator = vine.create({
  search: vine.string().trim().maxLength(100).optional(),
})

export const enrolmentValidator = vine.create({
  params: params(),
  pupilIds: pupilIds(),
  from: day().optional(),
})

/**
 * "on" is the last day in the class or group.
 */
export const leavingValidator = vine.create({
  params: params(),
  pupilIds: pupilIds(),
  on: day().optional(),
})

/**
 * "on" is the first day in the new class.
 */
export const classChangeValidator = vine.create({
  fromId: id(),
  toId: id(),
  pupilIds: pupilIds(),
  on: day().optional(),
})

export const departureValidator = vine.create({ pupilIds: pupilIds(), lastDay: day() })
export const pupilListValidator = vine.create({ pupilIds: pupilIds() })
