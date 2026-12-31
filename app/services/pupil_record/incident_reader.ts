import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { IncidentPart, IncidentState } from '#contracts/pupil_record'
import type { Grant } from '#contracts/rights'
import Incident from '#models/incident'
import { namePupils } from '#services/attendance/pupils'
import { schoolTime } from '#services/calendar'
import { byName, describeName } from '#services/names'
import { kinOf } from '#services/pupil_record/access'
import {
  describeMeasure,
  keepUntilErased,
  withMeasureDetails,
} from '#services/pupil_record/describe'
import type { Rights } from '#services/rights_service'

const MOST_INCIDENTS = 500

const withDetails = (client: QueryClientContract) =>
  Incident.query({ client }).preload('kind').preload('author').preload('people')

/**
 * Describes incidents with everybody who was there: never for a family
 */
export async function describeIncidents(rows: Incident[], client: QueryClientContract) {
  const ids = rows.flatMap(({ people }) => people.map(({ id }) => id))
  const names = await namePupils(ids, schoolTime().day, client)
  return rows.map((row) => ({
    ...{ id: row.id, version: row.version, state: row.state },
    ...{ happenedOn: row.happenedOn, minute: row.minute, place: row.place, facts: row.facts },
    kind: { id: row.kind.id, name: row.kind.name },
    author: describeName(row.author),
    reportedAt: row.createdAt.toUTC().toISO()!,
    answer: row.answer,
    people: row.people
      .map(({ id, $extras }) => ({
        ...names.get(id)!,
        part: $extras.pivot_part as IncidentPart,
      }))
      .sort(byName),
  }))
}

/**
 * Lists the incidents that somebody handles, the last first. Those of their own family are only
 * counted: a colleague handles them.
 */
export async function listIncidents(
  state: IncidentState,
  rights: Rights,
  client: QueryClientContract
) {
  const isWhole = rights
    .of('record.handle')
    .some(({ scope }) => scope.kind === 'school' && scope.levelIds === null)
  const rows = await keepUntilErased(withDetails(client))
    .where({ state })
    .where((query) => {
      query.whereIn(
        'id',
        client
          .from('incident_people')
          .where(rights.pupils('record.handle', 'incident_people.pupil_id') as any)
          .select('incident_id')
      )
      if (isWhole) query.orWhereDoesntHave('people', () => {})
    })
    .orderBy('happenedOn', 'desc')
    .orderBy('createdAt', 'desc')
    .limit(MOST_INCIDENTS)
  const pupilIds = rows.flatMap(({ people }) => people.map(({ id }) => id))
  const reached = await rights.explainEach('record.handle', pupilIds, client)
  const kin = await kinOf(rights, client)
  const open = rows.filter(({ people }) => !people.some(({ id }) => kin.has(id)))
  return {
    grants: listed(rights, reached.values()),
    content: {
      incidents: await describeIncidents(open, client),
      ownFamilyCount: rows.length - open.length,
    },
  }
}

const listed = (rights: Rights, used: Iterable<Grant>) => [
  ...new Set([...rights.of('record.handle').slice(0, 1), ...used]),
]

/**
 * Finds an incident with what was decided after it, for the pupils that somebody handles
 */
export async function findIncident(id: string, rights: Rights, client: QueryClientContract) {
  return keepUntilErased(withDetails(client))
    .where({ id })
    .preload('measures', (query) =>
      keepUntilErased(withMeasureDetails(query as any))
        .where(rights.pupils('record.handle', 'measures.pupil_id') as any)
        .orderBy('createdAt')
    )
    .first()
}

export async function describeIncident(row: Incident, client: QueryClientContract) {
  const [content] = await describeIncidents([row], client)
  const names = await namePupils(
    row.measures.map(({ pupilId }) => pupilId),
    schoolTime().day,
    client
  )
  return {
    ...content,
    notes: row.notes,
    measures: row.measures.map((one) => describeMeasure(one, names)),
  }
}
