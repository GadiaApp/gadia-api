import vine from '@vinejs/vine'
import { ALERT_COLORS, ALERT_ICONS } from '#contracts/alerts'
import { line } from '#validators/people'

const id = () => vine.string().uuid().toLowerCase()

const content = () => ({
  name: line(100),
  heading: line(70),
  text: line(60).nullable(),
  icon: vine.enum(ALERT_ICONS),
  color: vine.enum(ALERT_COLORS),
  minutes: vine.number().withoutDecimals().range([1, 60]).nullable(),
  displayIds: vine.array(id()).distinct().maxLength(200),
})

export const newAlertModelValidator = vine.create(content())
export const alertModelChangeValidator = vine.create({
  params: vine.object({ id: id() }),
  version: vine.number().withoutDecimals().positive(),
  ...content(),
})

/**
 * "replaces" is the running alert that the person sees while choosing the next one
 */
export const alertStartValidator = vine.create({
  modelId: id(),
  replaces: id().nullable().optional(),
})
