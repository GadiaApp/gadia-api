import vine from '@vinejs/vine'
import { day } from '#validators/day'
import { line, personId } from '#validators/people'

const MOST_CLASSES = 100
const MOST_LARGE = 200

const id = () => vine.string().uuid().toLowerCase()
const yearParams = () => vine.object({ id: id() })
const version = () => vine.number({ strict: true }).withoutDecimals().range([1, 1_000_000])

const text = () => ({
  title: line(100),
  question: line(200),
  isSigned: vine.boolean({ strict: true }),
  giveBackTo: line(100).nullable(),
  giveBackOn: day().nullable(),
})

export const newFormValidator = vine.create({
  params: yearParams(),
  levelId: id(),
  ...text(),
})

export const formPreviewValidator = vine.create({
  params: yearParams(),
  levelId: id(),
  isLarge: vine.boolean({ strict: true }),
  ...text(),
})

export const formValidator = vine.create({
  params: vine.object({ id: id() }),
  version: version(),
  ...text(),
})

export const formSheetsValidator = vine.create({
  params: vine.object({ id: id() }),
  version: version(),
  classIds: vine.array(id()).distinct().minLength(1).maxLength(MOST_CLASSES),

  /**
   * Those who read better in large letters
   */
  largePupilIds: vine.array(personId()).distinct().maxLength(MOST_LARGE).optional(),
})

export const formFileValidator = vine.create({
  params: vine.object({ id: id() }),
  classId: id().optional(),
})

/**
 * The number that is printed at the bottom of a sheet, however it is typed
 */
const shortCode = () =>
  vine
    .string()
    .parse((value) =>
      typeof value === 'string' ? value.toUpperCase().replaceAll(/[\s-]/g, '') : value
    )
    .regex(/^[0-9A-HJKMNP-TV-Z]{8}$/)

export const pageLinkValidator = vine.create({
  params: vine.object({ id: id() }),
  short: shortCode(),
})

export const sheetAnswerValidator = vine.create({
  params: vine.object({ id: id() }),
  version: version(),

  /**
   * Empty when the pupil chose nothing
   */
  subjectIds: vine.array(id()).distinct().maxLength(20),
})

const pupils = () => vine.array(personId()).distinct().maxLength(2000)

export const choicesSavingValidator = vine.create({
  params: vine.object({ id: id() }),
  replacedIds: pupils(),
  keptIds: pupils(),
})
