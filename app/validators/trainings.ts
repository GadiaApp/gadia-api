import vine from '@vinejs/vine'
import { line, personId } from '#validators/people'
import { shortNameOfLevel } from '#validators/structure'

const id = () => vine.string().uuid().toLowerCase()
const params = () => vine.object({ id: id() })
const flag = () => vine.boolean({ strict: true })

export const newTrainingValidator = vine.create({
  params: params(),
  name: line(100),
  shortName: shortNameOfLevel(),
  hasElectives: flag(),
  nextId: id().nullable().optional(),
})

/**
 * The default training of a level only changes when another one takes its place
 */
export const trainingChangeValidator = vine.create({
  params: params(),
  name: line(100).optional(),
  shortName: shortNameOfLevel(),
  hasElectives: flag().optional(),
  isDefault: vine.literal(true).optional(),
  nextId: id().nullable().optional(),
})

export const classTrainingsValidator = vine.create({
  params: params(),
  trainingIds: vine.array(id()).distinct().maxLength(20),
})

/**
 * Without a training, the pupils go back to the usual one.
 */
export const pupilTrainingsValidator = vine.create({
  params: params(),
  pupilIds: vine.array(personId()).distinct().minLength(1).maxLength(200),
  trainingId: id().nullable(),
})

const subjectIds = () => vine.array(id()).distinct().maxLength(100)

export const trainingOffersValidator = vine.create({
  params: params(),
  electiveIds: subjectIds(),
  optionIds: subjectIds(),
})
