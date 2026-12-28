import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import { PERMISSIONS, REGIMES, STUDY_PLACES } from '#contracts/leave'
import { day } from '#validators/day'

const MOST_PUPILS = 1000
const MOST_CHANGED = 200

const isGiven = vine.createRule((_value: unknown, _options: undefined, field: FieldContext) => {
  if (field.data.regime === undefined && field.data.permission === undefined)
    field.report('Nothing was decided', 'decided', field)
})

const id = () => vine.string().uuid().toLowerCase()
const minute = () => vine.number().withoutDecimals().min(0).max(1440)

const period = () =>
  vine.object({
    day: day(),
    startMinute: minute(),
    endMinute: minute(),
    place: vine.enum(STUDY_PLACES),
  })

export const studyDayValidator = vine.create({ params: vine.object({ day: day() }) })

export const studyPeriodValidator = vine.create({ params: period() })

export const studyListValidator = vine.create({
  params: period(),
  version: vine.number({ strict: true }).withoutDecimals().min(0),
  present: vine.array(id()).maxLength(MOST_PUPILS).distinct(),
  absent: vine.array(id()).maxLength(MOST_PUPILS).distinct(),
})

export const gateValidator = vine.create({
  name: vine.string().trim().minLength(2).maxLength(100),
})

export const leaveRulesValidator = vine.create({
  pupilIds: vine.array(id()).minLength(1).maxLength(MOST_CHANGED).distinct().use(isGiven()),
  regime: vine.enum(REGIMES).nullable().optional(),
  permission: vine.enum(PERMISSIONS).nullable().optional(),
})
