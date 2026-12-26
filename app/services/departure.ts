import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { LastEnrolment } from '#exceptions/structure_exceptions'
import Enrolment from '#models/enrolment'

/**
 * Ends the class and every group of a pupil who leaves the school, "lastDay"
 * included. What starts later disappears, in the next year too. The record
 * stays.
 */
export async function endSchooling(
  pupilId: string,
  lastDay: string,
  client: TransactionClientContract
) {
  const links = await Enrolment.query({ client }).where({ pupilId })
  if (!links.some(({ startsOn }) => startsOn <= lastDay)) throw new LastEnrolment()
  for (const link of links) {
    if (link.startsOn > lastDay) await link.delete()
    else if (!link.endsOn || link.endsOn > lastDay) await link.merge({ endsOn: lastDay }).save()
  }
}

const dayOf = ({ endsOn, group }: Enrolment) => endsOn ?? group.schoolYear.endsOn

/**
 * Finds what ended on the day a pupil left, or null for one who is still here:
 * their last class or group then goes on until the end of its year.
 */
export async function findDeparture(pupilId: string, client?: TransactionClientContract) {
  const links = await Enrolment.query({ client })
    .where({ pupilId })
    .preload('group', (group) => group.preload('schoolYear'))
  const last = links.reduce<Enrolment | null>(
    (latest, link) => (!latest || dayOf(link) > dayOf(latest) ? link : latest),
    null
  )
  if (!last || dayOf(last) >= last.group.schoolYear.endsOn) return null
  const lastDay = dayOf(last)
  return {
    lastDay,
    year: last.group.schoolYear,
    links: links.filter((link) => dayOf(link) === lastDay),
  }
}

export type Departure = NonNullable<Awaited<ReturnType<typeof findDeparture>>>

/**
 * Goes on with the class and the groups that ended on the last day. What was
 * planned after it does not come back.
 */
export async function resumeSchooling(
  { links, year }: Departure,
  client: TransactionClientContract
) {
  for (const link of links) {
    await link.useTransaction(client).merge({ endsOn: year.endsOn }).save()
  }
}
