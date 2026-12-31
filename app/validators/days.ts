import { DateTime } from 'luxon'
import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import { REPAIR_SCOPES } from '#contracts/solver'
import { day } from '#validators/day'
import { line } from '#validators/people'

const MOST_DAYS = 21
const MOST_LETTERS = 300
const MINUTES = 1440

const id = () => vine.string().uuid().toLowerCase()
const params = () => vine.object({ id: id() })
const minute = () => vine.number().withoutDecimals().range([0, MINUTES])

export const isShort = vine.createRule(
  (value: unknown, _options: undefined, field: FieldContext) => {
    const { from } = field.data
    if (typeof value !== 'string' || typeof from !== 'string') return
    const length = DateTime.fromISO(value).diff(DateTime.fromISO(from), 'days').days
    if (length >= MOST_DAYS) field.report('This period is too long', 'shortPeriod', field)
  }
)

const isRound = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  if (typeof value === 'number' && value % 5 !== 0)
    field.report('This hour is not a multiple of five minutes', 'roundMinute', field)
})

const choice = () => ({
  params: params(),
  version: vine.number().withoutDecimals().positive(),
  isUrgent: vine.boolean(),
})

const period = () => ({
  startsOn: day(),
  startMinute: minute(),
  endsOn: day(),
  endMinute: minute(),
})

export const dayValidator = vine.create({ params: vine.object({ day: day() }) })

export const placesValidator = vine.create({
  params: params(),
  from: day(),
  to: day().use(isShort()),
})

export const freeRoomsValidator = vine.create({
  params: params(),
  day: day().optional(),
  startMinute: minute().optional().requiredIfExists('day'),
})

export const substituteValidator = vine.create({
  ...choice(),
  teacherId: id(),
  absentId: id().nullable(),
  until: day().optional(),
})

export const choiceValidator = vine.create(choice())

export const moveValidator = vine.create({
  ...choice(),
  day: day(),
  startMinute: minute(),
  roomIds: vine.array(id()).distinct().maxLength(10).optional(),
})

/**
 * The moves of a repair, seen and accepted together
 */
export const movesValidator = vine.create({
  isUrgent: vine.boolean(),
  moves: vine
    .array(
      vine.object({
        id: id(),
        version: vine.number().withoutDecimals().positive(),
        day: day(),
        startMinute: minute(),
        roomIds: vine.array(id()).distinct().maxLength(10).optional(),
      })
    )
    .minLength(1)
    .maxLength(50)
    .distinct('id'),
})

export const dayRepairValidator = vine.create({
  params: vine.object({ day: day() }),
  lessonIds: vine.array(id()).distinct().minLength(1).maxLength(30),
  scope: vine.enum(REPAIR_SCOPES),
})

const flag = () => vine.boolean({ strict: true })
const roomIds = () => vine.array(id()).distinct().maxLength(10)
const teacherIds = () => vine.array(id()).distinct().maxLength(10)
const seen = (most: number) =>
  vine
    .array(vine.object({ id: id(), version: vine.number().withoutDecimals().positive() }))
    .maxLength(most)
    .distinct('id')

/**
 * By five minutes: a lesson can start and end outside the slots
 */
const freeMinute = () => minute().use(isRound())

/**
 * "isPending" keeps these rooms without telling anybody, or tells that somebody still looks for one
 */
export const lessonRoomsValidator = vine.create({
  ...choice(),
  roomIds: roomIds(),
  isPending: flag().optional(),
  until: day().optional(),
})

export const roomChoiceValidator = vine.create({
  params: params(),
  version: vine.number().withoutDecimals().positive(),
  roomId: id().nullable(),
  until: day().optional(),
})

export const lessonTeachersValidator = vine.create({
  ...choice(),
  teacherIds: teacherIds().minLength(1),
  until: day().optional(),
})

export const lessonHoursValidator = vine.create({
  ...choice(),
  startMinute: freeMinute(),
  endMinute: freeMinute(),
})

const MOST_LESSONS = 500

export const lessonChoicesValidator = vine.create({
  isUrgent: vine.boolean(),
  lessons: seen(MOST_LESSONS).minLength(1),
})

const extraMoment = () => ({
  day: day(),
  startMinute: freeMinute(),
  endMinute: freeMinute(),
  groupIds: vine.array(id()).distinct().minLength(1).maxLength(50),
  teacherIds: teacherIds(),
})

export const extraCheckValidator = vine.create(extraMoment())

export const extraLessonValidator = vine.create({
  ...extraMoment(),
  subjectId: id(),
  roomIds: roomIds(),
  isRoomPending: flag(),
  isUrgent: vine.boolean(),
  replaced: seen(50),
})

export const lessonNoteValidator = vine.create({
  params: params(),
  version: vine.number().withoutDecimals().positive(),
  note: line(200).nullable(),
})

export const exchangeValidator = vine.create({
  ...choice(),
  other: vine.object({ id: id(), version: vine.number().withoutDecimals().positive() }),
})

/**
 * A teacher is asked elsewhere for something that everybody at work can read. The reason of an
 * absence is only for the management.
 */
const isAbsence = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  if (value && field.parent.duty) field.report('A duty has no hidden reason', 'duty', field)
})

export const teacherAbsenceValidator = vine.create({
  teacherIds: vine.array(id()).distinct().minLength(1).maxLength(200),
  ...period(),
  duty: line(100).nullable().optional(),
  reason: vine.string().trim().maxLength(MOST_LETTERS).use(isAbsence()).nullable().optional(),
})

export const absencePeriodValidator = vine.create({
  params: params(),
  ...period(),
  duty: line(100).optional(),
})

export const outingValidator = vine.create({
  groupId: id(),
  escortIds: vine.array(id()).distinct().maxLength(50).optional(),
  ...period(),
  isUrgent: vine.boolean().optional(),
})

export const outingEndValidator = vine.create({ params: params(), isUrgent: vine.boolean() })
