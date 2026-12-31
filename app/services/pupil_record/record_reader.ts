import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { HEAD_DECISIONS, type MeasureView } from '#contracts/pupil_record'
import type { Action, Grant } from '#contracts/rights'
import Incident from '#models/incident'
import Measure from '#models/measure'
import NotebookEntry from '#models/notebook_entry'
import { readYearDays } from '#services/attendance/history'
import { DateTime } from 'luxon'
import { kinOf } from '#services/pupil_record/access'
import {
  describeAll,
  keepUntilErased,
  withEntryDetails,
  withMeasureDetails,
} from '#services/pupil_record/describe'
import { describeIncidents } from '#services/pupil_record/incident_reader'
import type { Rights } from '#services/rights_service'

const MOST_ROWS = 1000

const VIEWS: Record<MeasureView, string> = {
  todo: `measures.state = 'given' and (type in ('apology', 'work', 'detention')
    or type = 'community_service' and (suspended_until is null or lifted_on is not null))`,
  prepared: "measures.state = 'prepared'",
  held: "measures.shown_from is null and measures.state not in ('prepared', 'cancelled')",
  all: 'true',
}

const measuresOf = (client: QueryClientContract) =>
  keepUntilErased(withMeasureDetails(Measure.query({ client })))
    .orderByRaw('coalesce(given_on, created_at::date) desc')
    .orderBy('createdAt', 'desc')
    .limit(MOST_ROWS)

const entriesOf = (client: QueryClientContract) =>
  keepUntilErased(withEntryDetails(NotebookEntry.query({ client })))
    .orderBy('createdAt', 'desc')
    .limit(MOST_ROWS)

/**
 * The rights behind what is shown. An empty list is shown too.
 */
async function usedFor(
  action: Action,
  rows: { pupilId: string }[],
  rights: Rights,
  client: QueryClientContract
): Promise<Grant[]> {
  const ids = [...new Set(rows.map(({ pupilId }) => pupilId))]
  const used = await rights.explainAll(action, ids, client)
  return [...new Set([...rights.of(action).slice(0, 1), ...used])]
}

/**
 * Lists the measures that somebody handles, without those of their own family
 */
export async function listMeasures(view: MeasureView, rights: Rights, client: QueryClientContract) {
  const kin = await kinOf(rights, client)
  const rows = await measuresOf(client)
    .whereRaw(VIEWS[view])
    .where(rights.pupils('record.handle', 'measures.pupil_id') as any)
    .whereNotIn('pupilId', [...kin])
  const { measures } = await describeAll(rows, [], client)
  return { grants: await usedFor('record.handle', rows, rights, client), content: { measures } }
}

/**
 * Lists the words that are held back, or those that the families have to sign
 */
export async function listEntries(rights: Rights, client: QueryClientContract) {
  const kin = await kinOf(rights, client)
  const rows = await entriesOf(client)
    .where(rights.pupils('record.handle', 'notebook_entries.pupil_id') as any)
    .whereNotIn('pupilId', [...kin])
  const { entries } = await describeAll([], rows, client)
  return { grants: await usedFor('record.handle', rows, rights, client), content: { entries } }
}

type Described = Awaited<ReturnType<typeof describeAll>>['measures'][number]

const describeDetention = ({ id, version, pupil, state, task, ...when }: Described) => ({
  ...{ id, version, pupil, state, task },
  ...{ startsOn: when.startsOn, startMinute: when.startMinute, endMinute: when.endMinute },
  ...{ room: when.room, supervisor: when.supervisor },
})

const byHour = (one: { startMinute: number | null }, other: { startMinute: number | null }) =>
  (one.startMinute ?? 0) - (other.startMinute ?? 0)

/**
 * Lists the detentions of a day. Who watches over them reads what the pupil has to do, and not
 * why they are there.
 */
export async function listDetentions(day: string, rights: Rights, client: QueryClientContract) {
  const kin = await kinOf(rights, client)
  const rows = await measuresOf(client)
    .where({ type: 'detention', startsOn: day })
    .whereIn('state', ['given', 'done', 'missed'])
    .where(rights.pupils('detention.watch', 'measures.pupil_id') as any)
    .whereNotIn('pupilId', [...kin])
  const { measures } = await describeAll(rows, [], client)
  return {
    grants: await usedFor('detention.watch', rows, rights, client),
    content: { detentions: measures.map(describeDetention).sort(byHour) },
  }
}

/**
 * What a person has written this year, and the detentions that they watch over. They keep reading
 * it after the pupil has changed class. They do not read who was added to their report later, and
 * read about their own family as a family does.
 */
export async function readOwnWritings(rights: Rights, client: QueryClientContract) {
  const { from } = await readYearDays(client)
  const { personId } = rights
  const incidents = await Incident.query({ client })
    .where({ authorId: personId })
    .where('happenedOn', '>=', from)
    .preload('kind')
    .preload('author')
    .preload('people')
    .orderBy('happenedOn', 'desc')
    .orderBy('createdAt', 'desc')
  const kin = await kinOf(rights, client)
  const own = incidents.filter(
    ({ people }) => !people.some(({ id, $extras }) => kin.has(id) && !$extras.pivot_is_reported)
  )
  for (const { people } of own)
    people.splice(0, people.length, ...people.filter(({ $extras }) => $extras.pivot_is_reported))
  const measures = await measuresOf(client)
    .where({ authorId: personId })
    .whereNotIn('pupilId', [...kin])
    .whereNotIn('type', [...HEAD_DECISIONS])
  const entries = await entriesOf(client)
    .where({ authorId: personId })
    .whereNotIn('pupilId', [...kin])
  const watched = await measuresOf(client)
    .where({ supervisorId: personId })
    .whereNotIn('pupilId', [...kin])
    .where('startsOn', '>=', from)
    .whereIn('state', ['given', 'done', 'missed'])
  const detentions = await describeAll(watched, [], client)
  return {
    grants: rights.of('record.write').slice(0, 1),
    content: {
      incidents: await describeIncidents(own, client),
      ...(await describeAll(measures, entries, client)),
      detentions: detentions.measures.map(describeDetention),
    },
  }
}

/**
 * Everything about one pupil, for those who handle it. An incident where their own family was too is
 * for a colleague.
 */
export async function readPupilRecord(
  pupilId: string,
  kin: Set<string>,
  client: QueryClientContract
) {
  const rows = await keepUntilErased(Incident.query({ client }))
    .whereIn('id', client.from('incident_people').where('pupil_id', pupilId).select('incident_id'))
    .preload('kind')
    .preload('author')
    .preload('people')
    .orderBy('happenedOn', 'desc')
  const incidents = rows.filter(({ people }) => !people.some(({ id }) => kin.has(id)))
  const measures = await measuresOf(client).where({ pupilId })
  const entries = await entriesOf(client).where({ pupilId })
  return {
    incidents: await describeIncidents(incidents, client),
    ...(await describeAll(measures, entries, client)),
  }
}

/**
 * What the families of a class have read, for its head teachers. No incident is told, not even
 * that there was one.
 */
export async function readClassRecords(rights: Rights, client: QueryClientContract) {
  const now = DateTime.now().toJSDate()
  const inClass = (column: string) => rights.pupils('record.class', column) as any
  const kin = [...(await kinOf(rights, client))]
  const shownMeasures = await measuresOf(client)
    .whereNotIn('pupilId', kin)
    .where(inClass('measures.pupil_id'))
    .where('shownFrom', '<=', now)
  const shownEntries = await entriesOf(client)
    .whereNotIn('pupilId', kin)
    .where(inClass('notebook_entries.pupil_id'))
    .where('shownFrom', '<=', now)
  const { measures, entries } = await describeAll(shownMeasures, shownEntries, client)
  return {
    grants: rights.of('record.class'),
    content: {
      measures: measures.map(({ incidentId: _incident, heardOn: _heard, ...one }) => one),
      entries,
    },
  }
}
