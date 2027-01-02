import vine from '@vinejs/vine'
import { ACADEMIES, type Academy } from '#contracts/academies'
import { CLOSURE_KINDS } from '#models/closed_period'
import { day } from '#validators/day'
import { line, paragraph } from '#validators/people'

export const SHORT_NAME_LENGTH = 20
export const COLOURS = 14

const id = () => vine.string().uuid().toLowerCase()
const params = () => vine.object({ id: id() })
const flag = () => vine.boolean({ strict: true })
const capacity = () => vine.number().withoutDecimals().range([1, 10_000]).nullable()
const typeIds = () => vine.array(id()).distinct().maxLength(50)

const subject = () => ({
  shortName: line(SHORT_NAME_LENGTH).optional(),
  code: line(20).nullable().optional(),
  colour: vine.number().withoutDecimals().range([1, COLOURS]).optional(),
  isActive: flag().optional(),
  isElective: flag().optional(),
  isGeneric: flag().optional(),
})

export const newSubjectValidator = vine.create({ name: line(100), ...subject() })
export const subjectChangeValidator = vine.create({
  params: params(),
  name: line(100).optional(),
  ...subject(),
})

export const subjectPartsValidator = vine.create({
  params: params(),
  partIds: vine.array(id()).distinct().maxLength(5),
})

/**
 * Of a level or of a training, such as "1RE". It begins the names of the groups that Gadia makes.
 */
export const shortNameOfLevel = () => line(SHORT_NAME_LENGTH).nullable().optional()

export const newLevelValidator = vine.create({ name: line(100), shortName: shortNameOfLevel() })
export const levelChangeValidator = vine.create({
  params: params(),
  name: line(100).optional(),
  shortName: shortNameOfLevel(),
})

/**
 * Types of room only have a name
 */
export const newNameValidator = vine.create({ name: line(100) })
export const nameChangeValidator = vine.create({ params: params(), name: line(100) })

export const equipmentChangeValidator = vine.create({
  params: params(),
  name: line(100).optional(),
  isActive: flag().optional(),
})

export const levelOrderValidator = vine.create({ ids: vine.array(id()).distinct().maxLength(100) })

const address = () => paragraph(500).nullable().optional()
export const newSiteValidator = vine.create({ name: line(100), address: address() })
export const siteChangeValidator = vine.create({
  params: params(),
  name: line(100).optional(),
  address: address(),
})

/**
 * Several rooms alike are created at once. The site can be left out while the
 * school has a single one.
 */
export const newRoomsValidator = vine.create({
  names: vine.array(line(50)).minLength(1).maxLength(100),
  siteId: id().optional(),
  capacity: capacity().optional(),
  typeIds: typeIds().optional(),
})
export const roomChangeValidator = vine.create({
  params: params(),
  name: line(50).optional(),
  siteId: id().optional(),
  capacity: capacity().optional(),
  typeIds: typeIds().optional(),
  isActive: flag().optional(),
  isOpenToPupils: flag().optional(),
})

export const newYearValidator = vine.create({ name: line(50), startsOn: day(), endsOn: day() })
export const yearChangeValidator = vine.create({
  params: params(),
  name: line(50).optional(),
  startsOn: day().optional(),
  endsOn: day().optional(),
})

const termPlan = () => ({
  name: line(100),
  levelIds: vine.array(id()).distinct().maxLength(100),
  terms: vine
    .array(vine.object({ id: id().optional(), name: line(100), startsOn: day(), endsOn: day() }))
    .distinct('id')
    .minLength(1)
    .maxLength(20),
})

export const newTermPlanValidator = vine.create({ params: params(), ...termPlan() })

/**
 * The terms without an identifier are new, and those left out are deleted.
 */
export const termPlanChangeValidator = vine.create({
  params: params(),
  version: vine.number().withoutDecimals().min(1),
  ...termPlan(),
})

export const newClosureValidator = vine.create({
  params: params(),
  name: line(100),
  kind: vine.enum(CLOSURE_KINDS),
  startsOn: day(),
  endsOn: day(),
})

/**
 * Several closures at once, as the official calendar gives them
 */
export const closureListValidator = vine.create({
  params: params(),
  closures: vine
    .array(
      vine.object({
        name: line(100),
        kind: vine.enum(CLOSURE_KINDS),
        startsOn: day(),
        endsOn: day(),
      })
    )
    .minLength(1)
    .maxLength(100),
})
export const officialClosuresValidator = vine.create({
  params: params(),
  academy: vine.enum(Object.keys(ACADEMIES) as Academy[]),
})
export const closureChangeValidator = vine.create({
  params: params(),
  name: line(100).optional(),
  kind: vine.enum(CLOSURE_KINDS).optional(),
  startsOn: day().optional(),
  endsOn: day().optional(),
})

/**
 * "fromId" is the year that is copied.
 */
export const yearResetValidator = vine.create({ params: params(), keepsWishes: flag() })

export const yearCopyValidator = vine.create({
  params: params(),
  fromId: id(),
  withCourses: flag(),
  withGroups: flag().optional(),
})
