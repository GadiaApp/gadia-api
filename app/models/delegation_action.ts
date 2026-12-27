import { DelegationActionSchema } from '#database/schema'
import type { Action } from '#contracts/rights'

/**
 * One of the rights of a loan. The loan and the right make its key.
 */
export default class DelegationAction extends DelegationActionSchema {
  declare action: Action
}
