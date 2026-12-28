import { LeaveRuleSchema } from '#database/schema'
import type { LeavePermission, Regime } from '#contracts/leave'

/**
 * Where a pupil eats and when they can go out, for some time
 */
export default class LeaveRule extends LeaveRuleSchema {
  declare regime: Regime | null
  declare permission: LeavePermission | null
}
