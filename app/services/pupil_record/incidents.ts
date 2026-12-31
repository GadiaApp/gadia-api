import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { IncidentPart, IncidentState } from '#contracts/pupil_record'
import type { Grant } from '#contracts/rights'
import {
  IncidentKindRefused,
  IncidentNotFound,
  PersonHasMeasure,
} from '#exceptions/record_exceptions'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import { InvalidLinkDates } from '#exceptions/people_exceptions'
import Incident from '#models/incident'
import IncidentKind from '#models/incident_kind'
import Measure from '#models/measure'
import Occurrence from '#models/occurrence'
import { openPupils, refuseOwnFamily } from '#services/pupil_record/access'
import { checkNames } from '#services/pupil_record/names_check'
import { lastDayOfIncident } from '#services/pupil_record/retention'
import type { Rights } from '#services/rights_service'

export interface PersonInvolved {
  pupilId: string
  part: IncidentPart
}

export interface IncidentReport {
  kindId: string
  happenedOn: string
  minute?: number | null
  place?: string | null
  facts: string
  people: PersonInvolved[]
  occurrenceId?: string | null
}

export interface IncidentHandling {
  version: number
  kindId?: string
  people?: PersonInvolved[]
  state?: IncidentState
  notes?: string | null
  answer?: string | null
}

/**
 * "isReported" tells those whom the author has named: they do not read who was added later
 */
export interface KnownPerson extends PersonInvolved {
  isReported: boolean
}

export async function peopleOf(incidentId: string, client: QueryClientContract) {
  const rows = await client
    .from('incident_people')
    .where('incident_id', incidentId)
    .select('pupil_id', 'part', 'is_reported')
  return rows.map((row): KnownPerson => ({
    ...{ pupilId: row.pupil_id, part: row.part, isReported: row.is_reported },
  }))
}

/**
 * Tells with which rights somebody handles an incident, or null. One of its pupils is enough: the
 * school life of a level has to know who else was there. Without any pupil, it takes somebody who
 * follows the whole school.
 */
export async function explainIncident(
  pupilIds: string[],
  rights: Rights,
  client: QueryClientContract
): Promise<Grant[] | null> {
  if (pupilIds.length > 0) {
    const grants = await rights.explainAll('record.handle', pupilIds, client)
    return grants.length > 0 ? grants : null
  }
  const whole = rights
    .of('record.handle')
    .find(({ scope }) => scope.kind === 'school' && scope.levelIds === null)
  return whole ? [whole] : null
}

/**
 * Writes what has happened. What the author has reported stays as they wrote it: those who handle
 * it add their own notes.
 */
export default class Incidents {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  async report({ people, ...said }: IncidentReport) {
    if (said.happenedOn > this.rights.day) throw new InvalidLinkDates()
    const ids = people.map(({ pupilId }) => pupilId)
    const grants =
      ids.length > 0
        ? await openPupils('record.write', ids, this.rights, this.trx)
        : this.rights.of('record.write').slice(0, 1)
    await this.checkKind(said.kindId)
    const row = await Incident.create(
      {
        ...said,
        occurrenceId: await this.knownLesson(said.occurrenceId),
        authorId: this.rights.personId,
        state: 'open',
        erasedOn: lastDayOfIncident(said.happenedOn),
        version: 1,
      },
      { client: this.trx }
    )
    await this.write(
      row,
      people.map((one) => ({ ...one, isReported: true }))
    )
    return { id: row.id, grants }
  }

  async handle(id: string, { version, people, kindId, ...values }: IncidentHandling) {
    const row = await Incident.query({ client: this.trx }).where({ id }).forUpdate().first()
    if (!row) throw new IncidentNotFound()
    const known = await peopleOf(id, this.trx)
    const grants = await explainIncident(
      known.map(({ pupilId }) => pupilId),
      this.rights,
      this.trx
    )
    if (!grants) throw new IncidentNotFound()
    const involved = [...known, ...(people ?? [])].map(({ pupilId }) => pupilId)
    await refuseOwnFamily(involved, this.rights, this.trx)
    if (row.version !== version) throw new ChangedMeanwhile()
    if (kindId && kindId !== row.kindId) await this.checkKind(kindId)
    if (people) await this.replacePeople(row, known, people)
    await row.merge({ ...values, kindId: kindId ?? row.kindId, version: version + 1 }).save()
    return { id, grants }
  }

  /**
   * Somebody who is added was maybe already named to a family
   */
  private async replacePeople(row: Incident, known: KnownPerson[], people: PersonInvolved[]) {
    const before = new Set(known.map(({ pupilId }) => pupilId))
    const added = people.map(({ pupilId }) => pupilId).filter((id) => !before.has(id))
    if (added.length > 0) await openPupils('record.write', added, this.rights, this.trx)
    const measures = await Measure.query({ client: this.trx }).where('incidentId', row.id)
    const stay = new Set(people.map(({ pupilId }) => pupilId))
    if (measures.some(({ pupilId }) => !stay.has(pupilId))) throw new PersonHasMeasure()
    await checkNames(
      measures,
      people.map(({ pupilId }) => pupilId),
      this.trx
    )
    await this.trx.from('incident_people').where('incident_id', row.id).delete()
    const reported = new Set(known.filter((one) => one.isReported).map(({ pupilId }) => pupilId))
    await this.write(
      row,
      people.map((one) => ({ ...one, isReported: reported.has(one.pupilId) }))
    )
  }

  private async write({ id }: Incident, people: KnownPerson[]) {
    if (people.length === 0) return
    const once = new Map(people.map((one) => [one.pupilId, one]))
    const rows = [...once.values()].map(({ pupilId, part, isReported }) => ({
      ...{ incident_id: id, pupil_id: pupilId, part, is_reported: isReported },
    }))
    await this.trx.table('incident_people').multiInsert(rows)
  }

  private async checkKind(id: string) {
    const kind = await IncidentKind.query({ client: this.trx })
      .where({ id })
      .whereNull('withdrawnAt')
      .forShare()
      .first()
    if (!kind) throw new IncidentKindRefused()
  }

  private async knownLesson(id: string | null | undefined) {
    if (!id) return null
    const lesson = await Occurrence.find(id, { client: this.trx })
    return lesson?.id ?? null
  }
}
