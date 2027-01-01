import vine from '@vinejs/vine'
import { WISH_KINDS } from '#models/placement_wish'
import { TAKEN_ANSWERS } from '#services/year_plan/electives'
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
