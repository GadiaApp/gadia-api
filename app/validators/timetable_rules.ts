import vine from '@vinejs/vine'
import { AUDIENCES, LIMIT_KINDS } from '#models/load_limit'
import { GAP_KINDS } from '#models/subject_gap'
import { RULE_WEEKS } from '#models/unavailability'

const MINUTES_PER_DAY = 1440
const MOST_TARGETS = 200

const id = () => vine.string().uuid().toLowerCase()
const params = () => vine.object({ id: id() })
const version = () => vine.number().withoutDecimals().min(1)
const flag = () => vine.boolean({ strict: true })
const minutes = (least: number) => vine.number().withoutDecimals().range([least, MINUTES_PER_DAY])
const targets = () => vine.array(id()).distinct().maxLength(MOST_TARGETS)

/**
 * The same hours for every target: the former ones leave.
 */
export const hoursRuleValidator = vine.create({
  params: params(),
  version: version(),
  kind: vine.enum(['teacher', 'group', 'room'] as const),
  targetIds: targets().minLength(1),
  hours: vine
    .array(
      vine.object({
        weekday: vine.number().withoutDecimals().range([1, 7]),
        startMinute: minutes(0),
        endMinute: minutes(1),
        weeks: vine.enum(RULE_WEEKS),
        isRequired: flag(),
      })
    )
    .maxLength(100),
})

/**
 * Without any target, the values of the school
 */
export const limitsValidator = vine.create({
  params: params(),
  version: version(),
  audience: vine.enum(AUDIENCES),
  targetIds: targets(),
  limits: vine
    .array(
      vine.object({
        kind: vine.enum(LIMIT_KINDS),
        value: minutes(0).nullable(),
        isRequired: flag(),
      })
    )
    .distinct('kind'),
})

export const subjectRulesValidator = vine.create({
  params: params(),
  version: version(),
  limits: vine
    .array(
      vine.object({
        subjectId: id(),
        groupId: id().nullable(),
        dayLessons: vine.number().withoutDecimals().range([1, 20]).nullable(),
        dayMinutes: minutes(1).nullable(),
        isRequired: flag(),
      })
    )
    .maxLength(2000),
  gaps: vine
    .array(
      vine.object({
        subjectId: id(),
        otherSubjectId: id(),
        kind: vine.enum(GAP_KINDS),
        isRequired: flag(),
      })
    )
    .maxLength(500),
})

export const rulesCopyValidator = vine.create({
  params: params(),
  version: version(),
  fromId: id(),
})

export const recessRuleValidator = vine.create({
  params: params(),
  version: version(),
  protectsRecess: flag(),
  exemptsLongLessons: flag(),
})

export const placeRulesValidator = vine.create({
  params: params(),
  version: version(),
  lunch: vine
    .object({
      startMinute: minutes(0),
      endMinute: minutes(1),
      freeMinutes: minutes(1),
      isRequired: flag(),
    })
    .nullable(),
  travels: vine
    .array(
      vine.object({
        siteId: id(),
        otherSiteId: id(),
        minutes: vine.number().withoutDecimals().range([1, 240]),
      })
    )
    .maxLength(100),
})
