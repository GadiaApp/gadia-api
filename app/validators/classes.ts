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
})

export const headTeachersValidator = vine.create({
  params: params(),
  teacherIds: vine.array(personId()).distinct().maxLength(10),
})

/**
 * Without dates, somebody teaches during the whole year.
 */
const course = () => ({
  subjectId: id(),
  groupIds: vine.array(id()).distinct().maxLength(50),
  weeklyMinutes: vine.number().withoutDecimals().range([1, 3000]).nullable().optional(),
  teachers: vine
    .array(
      vine.object({
        id: id().optional(),
        teacherId: personId(),
        startsOn: day().optional(),
        endsOn: day().nullable().optional(),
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
