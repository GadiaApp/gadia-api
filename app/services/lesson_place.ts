import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Lesson from '#models/lesson'

/**
 * A lesson without a place, to place again
 */
export const NO_PLACE = {
  weekday: null,
  startMinute: null,
  endMinute: null,
  placedWeek: null,
  isLocked: false,
}

/**
 * Takes lessons off the grid. Their version goes up: a change prepared from
 * their former place is refused.
 */
export async function unplace(ids: string[], trx: TransactionClientContract) {
  if (ids.length === 0) return
  await Lesson.query({ client: trx }).whereIn('id', ids).increment('version', 1)
  await Lesson.query({ client: trx }).whereIn('id', ids).update(NO_PLACE)
}
