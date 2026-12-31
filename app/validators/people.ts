import vine from '@vinejs/vine'
import { ACCOUNT_STATES, PERSON_KINDS } from '#contracts/people'
import { day } from '#validators/day'

/**
 * PostgreSQL refuses some of the invisible characters.
 */
export const line = (maxLength: number) =>
  vine
    .string()
    .trim()
    .minLength(1)
    .maxLength(maxLength)
    .regex(/^\P{C}+$/u)

/**
 * Text on several lines, such as an address
 */
export const paragraph = (maxLength: number) =>
  vine
    .string()
    .trim()
    .minLength(1)
    .maxLength(maxLength)
    .regex(/^[\P{C}\n\r]+$/u)

export const personId = () => vine.string().uuid().toLowerCase()

const contact = () => ({
  usageName: line(100).nullable().optional(),
  contactEmail: vine.string().trim().email().maxLength(254).nullable().optional(),
  phone: line(30).nullable().optional(),
  postalAddress: paragraph(500).nullable().optional(),
  isContactConfidential: vine.boolean({ strict: true }).optional(),
})

const nationalNumber = () =>
  vine
    .string()
    .toUpperCase()
    .regex(/^[0-9A-Z]{10}[A-Z]$/)
    .nullable()

/**
 * Someone who is not in the school yet
 */
export const newPerson = () =>
  vine.object({ firstName: line(100), lastName: line(100), ...contact() })

/**
 * A missing field does not change, and null empties it.
 */
export const personChangeValidator = vine.create({
  params: vine.object({ id: personId() }),
  firstName: line(100).optional(),
  lastName: line(100).optional(),
  birthDate: day().nullable().optional(),
  nationalNumber: nationalNumber().optional(),
  birthPlace: line(100).nullable().optional(),
  ...contact(),
})

/**
 * "notThese" are the pupils of a close name who are somebody else.
 */
export const newPupilValidator = vine.create({
  params: vine.object({ id: personId() }),
  person: vine.object({
    firstName: line(100),
    lastName: line(100),
    birthDate: day(),
    nationalNumber: nationalNumber().optional(),
    birthPlace: line(100).nullable().optional(),
    ...contact(),
  }),
  from: day().optional(),
  notThese: vine.array(personId()).distinct().maxLength(200).optional(),
})

export const staffChangeValidator = vine.create({
  params: vine.object({ id: personId() }),
  firstName: line(100).optional(),
  lastName: line(100).optional(),
  staffNumber: vine
    .string()
    .toUpperCase()
    .regex(/^[0-9A-Z]{13}$/)
    .nullable()
    .optional(),
  ...contact(),
})

export const peopleFilters = () => ({
  search: vine.string().trim().minLength(2).maxLength(100).optional(),
  groupId: vine.string().uuid().toLowerCase().optional(),
  toActivateFor: vine.string().uuid().toLowerCase().optional(),
  kind: vine.enum(PERSON_KINDS).optional(),
  status: vine.enum(ACCOUNT_STATES).optional(),
})

export const searchValidator = vine.create({
  ...peopleFilters(),
  page: vine.number().withoutDecimals().range([1, 10_000]).optional(),
})

/**
 * "yearId" gives the year whose classes are printed: the next one, in summer.
 */
export const codesValidator = vine.create({
  personIds: vine.array(personId()).minLength(1).maxLength(200),
  yearId: vine.string().uuid().toLowerCase().optional(),
})

export const accountLinkValidator = vine.create({
  params: vine.object({ id: vine.string().uuid(), linkId: vine.string().uuid() }),
})
