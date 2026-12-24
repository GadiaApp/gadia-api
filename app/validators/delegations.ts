import vine from '@vinejs/vine'
import { ACTIONS } from '#contracts/rights'
import { day } from '#validators/day'
import { personId } from '#validators/people'

export const colleagueSearchValidator = vine.create({
  search: vine.string().trim().minLength(2).maxLength(100).optional(),
})

export const loanValidator = vine.create({
  borrowerId: personId(),
  actions: vine.array(vine.enum(ACTIONS)).minLength(1).maxLength(ACTIONS.length),
  from: day(),
  until: day(),
})
