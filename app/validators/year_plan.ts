import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import { WISH_KINDS } from '#models/placement_wish'
import { CLASS_PRIORITIES, CLASS_TRAITS, LASTING_PRIORITIES } from '#contracts/class_plan'
import { ORIENTATION_STAGES } from '#contracts/orientation'
import { PLAN_TYPES } from '#contracts/pupil_record'
import { TAKEN_ANSWERS } from '#services/year_plan/named_groups'
import { personId } from '#validators/people'

const id = () => vine.string().uuid().toLowerCase()
const count = (least: number, most: number) =>
  vine.number({ strict: true }).withoutDecimals().range([least, most])

/**
 * Blocks that the solver accepts at most
 */
const MOST_BLOCKS = 6

export const choicesValidator = vine.create({
  params: vine.object({ id: id() }),
  pupilIds: vine.array(personId()).distinct().minLength(1).maxLength(200),
  levelId: id(),
  subjectIds: vine.array(id()).distinct().maxLength(MOST_BLOCKS),
})

const subjects = () => vine.array(id()).distinct().maxLength(20)

export const optionsValidator = vine.create({
  params: vine.object({ id: id() }),
  pupilIds: vine.array(personId()).distinct().minLength(1).maxLength(200),
  added: subjects(),
  removed: subjects(),
})

export const wishValidator = vine.create({
  params: vine.object({ id: id() }),
  pupilIds: vine.array(personId()).distinct().fixedLength(2),
  kind: vine.enum(WISH_KINDS),
  reason: vine.string().trim().minLength(1).maxLength(500).nullable().optional(),
})

const levelParams = () => vine.object({ id: id(), levelId: id() })

export const levelValidator = vine.create({ params: levelParams() })

export const electiveSettingValidator = vine.create({
  params: levelParams(),
  version: count(0, 1_000_000),
  blocks: count(1, MOST_BLOCKS),
  offers: vine
    .array(
      vine.object({
        subjectId: id(),
        minSize: count(1, 100),
        maxSize: count(1, 100),
        maxTogether: count(1, 20),
      })
    )
    .distinct('subjectId')
    .maxLength(100),
})

const MOST_CLASSES = 100

const optionRule = () =>
  vine.object({
    subjectId: id(),
    classIds: vine.array(id()).distinct().maxLength(MOST_CLASSES),
    maxClasses: count(1, 3).nullable(),
    isSpread: vine.boolean({ strict: true }),
  })

/**
 * Refuses an order that forgets what always matters
 */
const isComplete = vine.createRule((value: unknown, _options: undefined, field: FieldContext) => {
  const isThere = (one: string) => Array.isArray(value) && value.includes(one)
  if (!LASTING_PRIORITIES.every(isThere))
    field.report('Some priorities are missing', 'complete', field)
})

export const classSettingValidator = vine.create({
  params: levelParams(),
  version: count(0, 1_000_000),
  classes: vine
    .array(vine.object({ classId: id(), maxSize: count(1, 100) }))
    .distinct('classId')
    .maxLength(MOST_CLASSES),
  rules: vine.array(optionRule()).distinct('subjectId').maxLength(100),
  maxElectives: count(1, 50).nullable(),
  priorities: vine
    .array(vine.enum([...CLASS_PRIORITIES, ...CLASS_TRAITS]))
    .distinct()
    .use(isComplete()),
  gathered: vine.array(vine.enum(CLASS_TRAITS)).distinct(),
  planTypes: vine.array(vine.enum(PLAN_TYPES)).distinct(),
})

const planParams = () => ({ params: vine.object({ id: id() }), version: count(1, 1_000_000) })

export const proposalValidator = vine.create({
  params: levelParams(),
  isByHand: vine.boolean({ strict: true }).optional(),
})

const rank = () => count(0, 2000)

export const planApplyValidator = vine.create({
  ...planParams(),
  taken: vine
    .array(vine.object({ rank: rank(), answer: vine.enum(TAKEN_ANSWERS) }))
    .distinct('rank')
    .maxLength(2000)
    .optional(),
})

export const planPlacesValidator = vine.create({
  params: vine.object({ id: id() }),
  pupilId: personId(),
})

export const planGroupValidator = vine.create({
  ...planParams(),
  subjectId: id(),
  block: count(0, MOST_BLOCKS - 1),
})

export const planGroupRemovalValidator = vine.create({ ...planParams(), rank: rank() })

export const pupilMoveValidator = vine.create({
  ...planParams(),
  pupilId: personId(),
  groups: vine.array(rank()).distinct().maxLength(MOST_BLOCKS),
})

export const classPlanValidator = vine.create(planParams())

export const classMoveValidator = vine.create({
  ...planParams(),
  pupilId: personId(),
  classId: id().nullable(),
  isKept: vine.boolean({ strict: true }),
})

const pupilIds = () => vine.array(personId()).distinct().minLength(1).maxLength(200)

/**
 * The first one is what the pupils want most. An empty list forgets those of the stage.
 */
export const requestsValidator = vine.create({
  params: vine.object({ id: id() }),
  pupilIds: pupilIds(),
  stage: vine.enum(ORIENTATION_STAGES),
  requests: vine
    .array(
      vine.object({
        levelId: id(),
        trainingId: id().nullable(),
        subjectIds: vine.array(id()).distinct().maxLength(MOST_BLOCKS),
      })
    )
    .maxLength(10),
})

export const confirmationValidator = vine.create({
  params: vine.object({ id: id() }),
  pupilIds: pupilIds(),
})

export const decisionValidator = vine.create({
  params: vine.object({ id: id() }),
  pupilIds: pupilIds(),
  trainingId: id().nullable(),
})
