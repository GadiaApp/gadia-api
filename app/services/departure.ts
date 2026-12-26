import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DepartureAhead } from '#exceptions/structure_exceptions'
import Departure from '#models/departure'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Person from '#models/person'
import { today } from '#services/calendar'
import { stateOf } from '#services/school_calendar'

const linksOf = (pupilId: string, client: TransactionClientContract) =>
  Enrolment.query({ client })
    .where({ pupilId })
    .preload('group', (group) => group.preload('schoolYear'))

function remember({ id, groupId, kind, startsOn, endsOn, group }: Enrolment) {
  const isWhole = !endsOn || endsOn >= group.schoolYear.endsOn
  return { id, groupId, kind, startsOn, endsOn: isWhole ? null : endsOn }
}

/**
 * Ends the class and every group of a pupil who leaves the school, "lastDay"
 * included. What starts later disappears, in the next year too. The record
 * stays. A departure that was already known is corrected. "check" receives the
 * enrolments of the last day. Gives the groups that changed.
 */
export async function endSchooling(
  pupilId: string,
  lastDay: string,
  client: TransactionClientContract,
  check: (current: Enrolment[], reopened: Group[]) => Promise<void> = async () => {}
) {
  await Person.query({ client }).where('id', pupilId).forUpdate()
  const reopened = await resumeSchooling(pupilId, client)
  const links = await linksOf(pupilId, client)
  const isCurrent = ({ startsOn, endsOn }: Enrolment) =>
    startsOn <= lastDay && (!endsOn || endsOn >= lastDay)
  await check(links.filter(isCurrent), reopened ?? [])

  const cut = links.filter(({ endsOn }) => !endsOn || endsOn > lastDay)
  const formerLinks = cut.map(remember)
  for (const link of cut) {
    if (link.startsOn > lastDay) await link.delete()
    else await link.merge({ endsOn: lastDay }).save()
  }
  await Departure.create({ pupilId, lastDay, formerLinks }, { client })
  return cut.map(({ group }) => group)
}

/**
 * Puts back what a departure ended or deleted, as it was, and forgets this
 * departure. An enrolment that somebody has changed since stays as it is. A year
 * that is over does not change. Gives the groups that change, or null without any departure.
 */
export async function resumeSchooling(pupilId: string, client: TransactionClientContract) {
  const departure = await Departure.query({ client }).where({ pupilId }).forUpdate().first()
  if (!departure) return null
  const { lastDay, formerLinks } = departure
  const former = new Map(formerLinks.map((link) => [link.id, link]))
  const kept = await linksOf(pupilId, client)
  const groups = await Group.query({ client })
    .whereIn(
      'id',
      formerLinks.map(({ groupId }) => groupId)
    )
    .preload('schoolYear')
  const changed: Group[] = []

  for (const link of kept) {
    const before = former.get(link.id)
    former.delete(link.id)
    const { schoolYear } = link.group
    if (!before || link.endsOn !== lastDay || stateOf(schoolYear) === 'over') continue
    const isWhole = !before.endsOn || before.endsOn > schoolYear.endsOn
    await link.merge({ endsOn: isWhole ? schoolYear.endsOn : before.endsOn }).save()
    changed.push(link.group)
  }
  for (const { endsOn, startsOn, ...link } of former.values()) {
    const group = groups.find(({ id }) => id === link.groupId)
    if (!group || startsOn <= lastDay || stateOf(group.schoolYear) === 'over') continue
    const { schoolYear: year } = group
    const first = startsOn < year.startsOn ? year.startsOn : startsOn
    const last = endsOn && endsOn < year.endsOn ? endsOn : year.endsOn
    if (last < first) continue
    await Enrolment.create({ ...link, pupilId, startsOn: first, endsOn: last }, { client })
    changed.push(group)
  }
  await departure.delete()
  return changed
}

/**
 * Finds the departure that limits a new enrolment. A pupil who comes back after
 * they left has none any more.
 */
async function findLimit(pupilId: string, from: string, client: TransactionClientContract) {
  const departure = await Departure.query({ client }).where({ pupilId }).first()
  if (!departure || from <= departure.lastDay) return departure
  if (departure.lastDay >= today()) throw new DepartureAhead()
  await departure.delete()
  return null
}

interface Planned {
  pupilId: string
  from: string
  planned: string
  yearEndsOn: string
}

/**
 * Writes an enrolment that stops with a departure already known. The day it
 * should have ended comes back if the departure is undone.
 */
export async function writeWithinDeparture(
  { pupilId, from, planned, yearEndsOn }: Planned,
  client: TransactionClientContract,
  write: (last: string) => Promise<Enrolment>
) {
  const departure = await findLimit(pupilId, from, client)
  if (!departure || planned <= departure.lastDay) return write(planned)
  const link = await write(departure.lastDay)
  const { id, groupId, kind, startsOn } = link
  const others = departure.formerLinks.filter((former) => former.id !== id)
  const endsOn = planned < yearEndsOn ? planned : null
  const formerLinks = [...others, { id, groupId, kind, startsOn, endsOn }]
  await departure.merge({ formerLinks }).save()
  return link
}

/**
 * Gives the day an enrolment should end without the departure of the pupil, or
 * nothing when it is the end of the year.
 */
export async function plannedEndOf(
  { id, pupilId, endsOn }: Enrolment,
  client: TransactionClientContract
) {
  const departure = await Departure.query({ client }).where({ pupilId }).first()
  const former = departure?.formerLinks.find((link) => link.id === id)
  return (former ? former.endsOn : endsOn) ?? undefined
}
