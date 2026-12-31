import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import { schoolTime } from '#services/calendar'

/**
 * How long a plan stays after its end
 */
const PLANS_KEPT_FOR = { years: 1 }

/**
 * An incident stays with the last sanction that came from it, even an expulsion
 */
const INCIDENTS = `
  delete from incidents i
  where i.erased_on < :day and not exists (
    select from measures m where m.incident_id = i.id)`

/**
 * The absence stays justified, without the reason why
 */
const STATEMENTS = `
  update absence_statements set text = null
  where id in (select statement_id from measures where erased_on < :day)`

/**
 * Erases what has left the file of the pupils. The signatures and the letters go with it.
 */
export async function purgeRecords(now: DateTime = DateTime.now()) {
  const { day } = schoolTime(undefined, now)
  const planLimit = DateTime.fromISO(day).minus(PLANS_KEPT_FOR).toISODate()!
  return db.transaction(async (trx) => {
    await trx.rawQuery(STATEMENTS, { day })
    const measures = await trx.from('measures').where('erased_on', '<', day).delete()
    const entries = await trx.from('notebook_entries').where('erased_on', '<', day).delete()
    const { rowCount: incidents } = await trx.rawQuery(INCIDENTS, { day })
    const plans = await trx.from('support_plans').where('ends_on', '<', planLimit).delete()
    return {
      ...{ measures: Number(measures), entries: Number(entries) },
      ...{ incidents: Number(incidents), plans: Number(plans) },
    }
  })
}
