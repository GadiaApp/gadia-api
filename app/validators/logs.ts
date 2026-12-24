import vine from '@vinejs/vine'
import { SECURITY_EVENT_KINDS } from '#contracts/logs'
import { ACTIONS } from '#contracts/rights'
import { day } from '#validators/day'
import { personId } from '#validators/people'

/**
 * "before" is the last line of the page already read.
 */
const page = () => ({ before: vine.string().uuid().toLowerCase().optional() })

const filters = () => ({
  personId: personId().optional(),
  from: day().optional(),
  until: day().optional(),
  ...page(),
})

export const securityLogValidator = vine.create({
  ...filters(),
  kind: vine.enum(SECURITY_EVENT_KINDS).optional(),
})

export const accessLogValidator = vine.create({
  ...filters(),
  action: vine.enum(ACTIONS).optional(),
})

export const ownEventsValidator = vine.create(page())
