import vine from '@vinejs/vine'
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

export const planVersionValidator = vine.create(planParams())

export const pupilMoveValidator = vine.create({
  ...planParams(),
  pupilId: personId(),
  groups: vine.array(count(0, 2000)).distinct().maxLength(MOST_BLOCKS),
})
