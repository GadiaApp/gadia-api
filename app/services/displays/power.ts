import type Display from '#models/display'
import type SchoolDay from '#services/displays/school_day'

export type Powered = Pick<Display, 'onFromMinute' | 'onUntilMinute' | 'forcedPower' | 'forcedDay'>

export interface PowerState {
  isOff: boolean

  /**
   * What decides of it: somebody for today, a day when the school is closed, or the hours of the display. Null
   * when nothing keeps it from being on.
   */
  reason: 'manual' | 'closed' | 'hours' | null
}

/**
 * Tells whether a display is off. The choice of somebody lasts until midnight: nobody has to
 * remember to undo it.
 */
export function readPower(
  { onFromMinute, onUntilMinute, forcedPower, forcedDay }: Powered,
  { day, minute, isClosed }: Pick<SchoolDay, 'day' | 'minute' | 'isClosed'>
): PowerState {
  if (forcedDay === day) return { isOff: forcedPower === 'off', reason: 'manual' }
  if (isClosed) return { isOff: true, reason: 'closed' }
  const isOutside =
    onFromMinute !== null &&
    onUntilMinute !== null &&
    (minute < onFromMinute || minute >= onUntilMinute)
  return { isOff: isOutside, reason: isOutside ? 'hours' : null }
}
