import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import { FAMILY_STATES, SCHOOL_STATES } from '#contracts/absences'
import { day, isWithinYear } from '#validators/day'
import { line, paragraph } from '#validators/people'

const MOST_ABSENCES = 1000
const MOST_RECIPIENTS = 5000

const DECISIONS = ['reasonId', 'familyState', 'schoolState', 'comment', 'until']

const isDecided = vine.createRule((_value: unknown, _options: undefined, field: FieldContext) => {
  const isEmpty = DECISIONS.every((name) => field.parent[name] === undefined)
  if (isEmpty) field.report('Nothing was decided', 'decided', field)
})

const isQuestion = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  const { familyState, schoolState } = field.parent
  if (value && familyState !== 'asked' && schoolState !== 'refused')
    field.report('This message goes with a question or a refusal', 'question', field)
})

/**
 * A question to the family cannot come with an answer of the school
 */
const isStillOpen = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  const { schoolState } = field.parent
  if (value === 'asked' && schoolState && schoolState !== 'open')
    field.report('A question leaves the absence open', 'open', field)
})

const isAboutOne = vine.createRule((_value: unknown, _options: undefined, field: FieldContext) => {
  if (field.parent.absences?.length !== 1)
    field.report('Only one absence can end at this hour', 'one', field)
})

const isExplained = vine.createRule((_value: unknown, _options: undefined, field: FieldContext) => {
  if (!field.data.reasonId && !field.data.text)
    field.report('A reason or a text is required', 'explained', field)
})

const whole = (least: number, most: number) =>
  vine.number({ strict: true }).withoutDecimals().range([least, most])

const id = () => vine.string().uuid().toLowerCase()
const flag = () => vine.boolean({ strict: true })

/**
 * Absences as they were read
 */
export const seen = (most = MOST_ABSENCES) =>
  vine
    .array(
      vine.object({ id: id(), version: vine.number({ strict: true }).withoutDecimals().min(1) })
    )
    .minLength(1)
    .maxLength(most)
    .distinct('id')

export const noticePreviewValidator = vine.create({ absences: seen() })

export const noticeValidator = vine.create({
  absences: seen(),
  recipients: vine.array(id()).minLength(1).maxLength(MOST_RECIPIENTS).distinct(),
})

/**
 * Only what is sent changes: a reason for a whole class leaves the text of each pupil
 */
export const absenceDecisionValidator = vine.create({
  absences: seen().use(isDecided()),
  reasonId: id().nullable().optional(),
  familyState: vine.enum(FAMILY_STATES).use(isStillOpen()).optional(),
  schoolState: vine.enum(SCHOOL_STATES).optional(),
  comment: paragraph(1000).nullable().optional(),
  familyMessage: paragraph(500).use(isQuestion()).nullable().optional(),
  until: whole(1, 1440).use(isAboutOne()).optional(),
})

const PERIOD = {
  params: vine.object({ id: id() }),
  startMinute: whole(0, 1439),
  endsOn: day(),
  endMinute: whole(1, 1440),
  reasonId: id().nullable().optional(),
  text: paragraph(1000).nullable().optional(),
}

/**
 * What a guardian says about a period
 */
export const statementValidator = vine.create({ ...PERIOD, startsOn: day().use(isExplained()) })

/**
 * What a guardian says on the telephone, sometimes without telling why
 */
export const schoolStatementValidator = vine.create({ ...PERIOD, startsOn: day() })

export const newAbsenceReasonValidator = vine.create({
  name: line(100),
  isValid: flag(),
  isCounted: flag(),
  isHealth: flag(),
  isShownToFamily: flag(),
})

export const absenceReasonChangeValidator = vine.create({
  params: vine.object({ id: id() }),
  name: line(100).optional(),
  isValid: flag().optional(),
  isCounted: flag().optional(),
  isHealth: flag().optional(),
  isShownToFamily: flag().optional(),
  isWithdrawn: flag().optional(),
})

const isAboveFirst = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  const { firstThreshold } = field.parent
  if (typeof value === 'number' && typeof firstThreshold === 'number' && value <= firstThreshold)
    field.report('The second threshold comes after the first one', 'thresholds', field)
})

export const attendanceSettingsValidator = vine.create({
  rollCallDelay: whole(1, 60),
  reminderDays: whole(1, 60),
  halfDayCut: whole(660, 900),
  firstThreshold: whole(1, 60),
  secondThreshold: whole(2, 62).use(isAboveFirst()),
  countsPartHalfDays: flag(),
})

const exemption = () => ({
  startsOn: day(),
  endsOn: day().use(isWithinYear('startsOn')),
  mustAttend: flag(),
})

export const newExemptionValidator = vine.create({
  pupilId: id(),
  subjectId: id(),
  ...exemption(),
})

export const exemptionChangeValidator = vine.create({
  params: vine.object({ id: id() }),
  ...exemption(),
})

/**
 * Month such as "2026-10"
 */
const monthParams = () => vine.object({ month: vine.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/) })

export const monthValidator = vine.create({ params: monthParams() })

export const thresholdValidator = vine.create({
  params: monthParams(),
  pupilId: id(),
  threshold: whole(1, 2),
  isHandled: flag(),
})
