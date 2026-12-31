import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  isPunishment,
  type Decider,
  type Outcome,
  type Publication,
  type Punishment,
  type HeadDecision,
} from '#contracts/pupil_record'
import { type Action, type Grant, isWork } from '#contracts/rights'
import {
  AlreadyShown,
  IncidentNotFound,
  MeasureInvalid,
  MeasureNotFound,
  MeasureStateRefused,
} from '#exceptions/record_exceptions'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import Measure from '#models/measure'
import Occurrence from '#models/occurrence'
import RecordSignature from '#models/record_signature'
import { lockPupils } from '#services/absences/refresh'
import { openPupils, refuseOwnFamily } from '#services/pupil_record/access'
import { announceExclusion, forgetExclusion } from '#services/pupil_record/exclusion_absence'
import { explainIncident, peopleOf } from '#services/pupil_record/incidents'
import {
  checkDecided,
  checkFree,
  type MeasureDetails,
  type MeasureShape,
  shapeOf,
} from '#services/pupil_record/measure_rules'
import { checkNames } from '#services/pupil_record/names_check'
import { isShown, momentOf } from '#services/pupil_record/publication'
import { endOfYear, lastDayOf } from '#services/pupil_record/retention'
import type { Rights } from '#services/rights_service'
import { rolesOf } from '#services/role_service'
import Incident from '#models/incident'

interface Origin {
  incidentId?: string | null
  occurrenceId?: string | null
}

export type NewPunishment = MeasureDetails &
  Origin & { type: Punishment; publication?: Publication }

export type NewDecision = MeasureDetails & Origin & { type: HeadDecision }

export type MeasureChange = MeasureDetails & { version: number }

/**
 * Followed until somebody tells what became of it
 */
const HAS_OUTCOME = ['apology', 'work', 'detention', 'community_service']

/**
 * What a family reads. When it changes, they have to read it again.
 */
const SHOWN_TO_FAMILY = [
  ...['type', 'reason', 'task', 'startsOn', 'endsOn', 'startMinute', 'endMinute'],
  ...['roomId', 'hours', 'suspendedUntil', 'decidedBy'],
]

/**
 * What can take the place of a lesson. The rest is changed without looking at the timetable.
 */
const MOVED = [
  ...['type', 'startsOn', 'startMinute', 'endMinute', 'roomId', 'supervisorId'],
] as (keyof MeasureShape)[]

/**
 * Punishments and sanctions. A punishment is given by anybody at work, and its author corrects it
 * until the family reads it. A sanction is prepared by the school life, and only counts once the
 * management has decided it.
 */
export default class Measures {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  async punish(pupilId: string, { publication = 'usual', ...given }: NewPunishment) {
    const grants = await this.open('record.write', pupilId)
    if (publication !== 'usual') grants.push(...(await this.open('record.handle', pupilId)))
    const shape = shapeOf(given)
    const origin = await this.originOf(pupilId, given, shape)
    await this.checkSupervisor(shape)
    await checkFree(shape, { pupilId, measureId: null, givenBy: this.rights.personId }, this.trx)
    const givenOn = this.rights.day
    const shownFrom = await momentOf(publication, this.trx)
    const row = await Measure.create(
      {
        ...{ ...shape, ...origin, pupilId, givenOn, state: 'given', version: 1 },
        ...{ decidedBy: null, heardOn: null },
        authorId: this.rights.personId,
        shownFrom,
        erasedOn: lastDayOf(shape.type, givenOn, shownFrom),
      },
      { client: this.trx }
    )
    return this.done(row, grants)
  }

  async prepare(pupilId: string, given: NewDecision) {
    const grants = await this.open('record.handle', pupilId)
    const shape = shapeOf(given)
    const origin = await this.originOf(pupilId, given, shape)
    const row = await Measure.create(
      {
        ...{ ...shape, ...origin, pupilId, state: 'prepared', version: 1 },
        authorId: this.rights.personId,
        erasedOn: endOfYear(this.rights.day),
      },
      { client: this.trx }
    )
    return this.done(row, grants)
  }

  async pronounce(
    id: string,
    {
      version,
      decidedBy,
      publication,
    }: { version: number; decidedBy: Decider; publication: Publication }
  ) {
    const { row, grants } = await this.find(id, 'sanction.pronounce', version)
    if (row.state !== 'prepared') throw new MeasureStateRefused()
    const givenOn = this.rights.day
    const shownFrom = await momentOf(publication, this.trx)
    checkDecided({ ...(row.$attributes as MeasureShape), decidedBy }, givenOn)
    await row
      .merge({
        ...{ decidedBy, givenOn, state: 'given', version: version + 1 },
        pronouncedBy: this.rights.personId,
        shownFrom,
        erasedOn: lastDayOf(row.type, givenOn, shownFrom),
      })
      .save()
    await announceExclusion(row, this.rights.personId, this.trx)
    return this.done(row, grants)
  }

  /**
   * The type can change as long as nothing is decided, and stays among the punishments or the
   * decisions of the head.
   */
  async change(id: string, { version, ...given }: MeasureChange) {
    const { row, grants } = await this.openToChange(id, version)
    if (row.state !== 'given' && row.state !== 'prepared') throw new MeasureStateRefused()
    if (isPunishment(given.type) !== isPunishment(row.type)) throw new MeasureInvalid()
    const isDecided = !isPunishment(row.type) && row.state === 'given'
    const shape = shapeOf(given)
    if (isDecided) {
      if (given.type !== row.type) throw new MeasureStateRefused()
      checkDecided(
        { ...shape, suspendedUntil: row.liftedOn ? null : shape.suspendedUntil },
        row.givenOn!
      )
    }
    if (isPunishment(row.type)) Object.assign(shape, { decidedBy: null, heardOn: null })
    await this.checkIncidentNames(row.pupilId, row.incidentId, shape)
    if (shape.supervisorId !== row.supervisorId) await this.checkSupervisor(shape)
    if (MOVED.some((name) => shape[name] !== row[name]))
      await checkFree(
        shape,
        { pupilId: row.pupilId, measureId: id, givenBy: row.authorId },
        this.trx
      )
    row.merge(shape)
    const isNew = SHOWN_TO_FAMILY.some((name) => name in row.$dirty)
    if (row.givenOn) row.erasedOn = lastDayOf(row.type, row.givenOn, row.shownFrom)
    await row.merge({ version: version + 1 }).save()
    if (isNew && isShown(row)) await this.askAgain(row)
    if (isDecided) await announceExclusion(row, this.rights.personId, this.trx)
    return this.done(row, grants)
  }

  /**
   * A family that has read it still sees that it was cancelled
   */
  async cancel(id: string, version: number) {
    const { row, grants } = await this.openToChange(id, version)
    if (row.state === 'cancelled') throw new MeasureStateRefused()
    await forgetExclusion(row, this.trx)
    if (!isShown(row)) await row.delete()
    else {
      const erasedOn = lastDayOf('warning', row.givenOn!, row.shownFrom)
      await row.merge({ state: 'cancelled', erasedOn, version: version + 1 }).save()
      await this.askAgain(row)
    }
    return this.done(row, grants)
  }

  /**
   * Tells what became of it. Whoever gave it or watched over it can do it too.
   */
  async conclude(id: string, version: number, outcome: Outcome) {
    const row = await this.lock(id)
    const grants = await this.explainOutcome(row)
    if (!grants) throw new MeasureNotFound()
    await refuseOwnFamily([row.pupilId], this.rights, this.trx)
    if (row.version !== version) throw new ChangedMeanwhile()
    const isOpen = ['given', 'done', 'missed'].includes(row.state) && HAS_OUTCOME.includes(row.type)
    const isWaiting = row.suspendedUntil !== null && row.liftedOn === null
    if (!isOpen || isWaiting) throw new MeasureStateRefused()
    await row.merge({ state: outcome, version: version + 1 }).save()
    return this.done(row, grants)
  }

  /**
   * Shows it to the family sooner, or holds it back. What the management has decided, only the
   * management shows.
   */
  async publish(id: string, version: number, publication: Publication) {
    const { row, grants } = await this.find(id, 'record.handle', version)
    if (row.state === 'prepared') throw new MeasureStateRefused()
    if (!isPunishment(row.type)) {
      const grant = await this.rights.explain('sanction.pronounce', row.pupilId, this.trx)
      if (!grant) throw new MeasureNotFound()
    }
    if (isShown(row)) throw new AlreadyShown()
    const shownFrom = await momentOf(publication, this.trx)
    const erasedOn = lastDayOf(row.type, row.givenOn!, shownFrom)
    await row.merge({ shownFrom, erasedOn, version: version + 1 }).save()
    return this.done(row, grants)
  }

  /**
   * Carries out a sanction that was waiting for another offence
   */
  async lift(
    id: string,
    {
      version,
      startsOn,
      endsOn,
    }: { version: number; startsOn?: string | null; endsOn?: string | null }
  ) {
    const { row, grants } = await this.find(id, 'sanction.pronounce', version)
    const isWaiting = row.state === 'given' && row.suspendedUntil !== null && row.liftedOn === null
    if (!isWaiting || row.suspendedUntil! < this.rights.day) throw new MeasureStateRefused()
    const shape = shapeOf({
      ...(row.$attributes as MeasureDetails),
      startsOn: startsOn ?? row.startsOn,
      endsOn: endsOn ?? row.endsOn,
    })
    checkDecided({ ...shape, suspendedUntil: null }, this.rights.day)
    await row
      .merge({
        ...{ startsOn: shape.startsOn, endsOn: shape.endsOn },
        ...{ liftedOn: this.rights.day, version: version + 1 },
      })
      .save()
    if (isShown(row)) await this.askAgain(row)
    await announceExclusion(row, this.rights.personId, this.trx)
    return this.done(row, grants)
  }

  private done({ id, pupilId }: Measure, grants: Grant[]) {
    return { id, pupilId, grants }
  }

  private async open(action: Action, pupilId: string) {
    const grants = await openPupils(action, [pupilId], this.rights, this.trx)
    await lockPupils([pupilId], this.trx)
    return grants
  }

  private async lock(id: string) {
    const known = await Measure.find(id, { client: this.trx })
    if (!known) throw new MeasureNotFound()
    await lockPupils([known.pupilId], this.trx)
    const row = await Measure.query({ client: this.trx }).where({ id }).forUpdate().first()
    if (!row) throw new MeasureNotFound()
    return row
  }

  /**
   * Opens a measure of a pupil whom somebody handles, and refuses what was read too long ago
   */
  private async find(id: string, action: Action, version: number) {
    const row = await this.lock(id)
    const grant = await this.rights.explain(action, row.pupilId, this.trx)
    if (!grant) throw new MeasureNotFound()
    await refuseOwnFamily(await this.concernedBy(row), this.rights, this.trx)
    if (row.version !== version) throw new ChangedMeanwhile()
    return { row, grants: [grant] }
  }

  /**
   * The pupil, and the others of the incident: the victim can be the child of the reader
   */
  private async concernedBy({ pupilId, incidentId }: Measure) {
    if (!incidentId) return [pupilId]
    const people = await peopleOf(incidentId, this.trx)
    return [pupilId, ...people.map((one) => one.pupilId)]
  }

  private async openToChange(id: string, version: number) {
    const row = await this.lock(id)
    const { personId } = this.rights
    if (await this.rights.explain('record.handle', row.pupilId, this.trx)) {
      const isDecided = !isPunishment(row.type) && row.state !== 'prepared'
      return this.find(id, isDecided ? 'sanction.pronounce' : 'record.handle', version)
    }
    const grant = await this.rights.explain('record.write', row.pupilId, this.trx)
    if (!grant || row.authorId !== personId || !isPunishment(row.type)) throw new MeasureNotFound()
    if (row.version !== version) throw new ChangedMeanwhile()
    if (isShown(row) || row.state !== 'given') throw new AlreadyShown()
    return { row, grants: [grant] }
  }

  private async checkSupervisor({ supervisorId }: MeasureShape) {
    if (!supervisorId) return
    const roles = await rolesOf(supervisorId, this.rights.day, this.trx)
    if (!roles.some(isWork)) throw new MeasureInvalid()
  }

  private async explainOutcome(row: Measure): Promise<Grant[] | null> {
    const actions: Action[] = ['record.handle']
    if (row.type === 'detention') actions.push('detention.watch')
    if ([row.authorId, row.supervisorId].includes(this.rights.personId) && isPunishment(row.type))
      actions.push('record.write')
    for (const action of actions) {
      const grant = await this.rights.explain(action, row.pupilId, this.trx)
      if (grant) return [grant]
    }
    return null
  }

  private async askAgain(row: Measure) {
    await RecordSignature.query({ client: this.trx }).where('measureId', row.id).delete()
    await row.merge({ warnedAt: null }).save()
  }

  /**
   * A teacher only builds on an incident that they have reported
   */
  private async originOf(
    pupilId: string,
    { incidentId, occurrenceId }: Origin,
    shape: MeasureShape
  ) {
    const lesson = occurrenceId ? await Occurrence.find(occurrenceId, { client: this.trx }) : null
    if (!incidentId) return { incidentId: null, occurrenceId: lesson?.id ?? null }
    const incident = await Incident.query({ client: this.trx })
      .where('id', incidentId)
      .forUpdate()
      .first()
    if (!incident) throw new IncidentNotFound()
    const people = await peopleOf(incidentId, this.trx)
    const ids = people.map((one) => one.pupilId)
    const isAuthor = incident.authorId === this.rights.personId
    const isKnown = isAuthor || (await explainIncident(ids, this.rights, this.trx)) !== null
    if (!isKnown || !ids.includes(pupilId)) throw new IncidentNotFound()
    if (!isAuthor) await refuseOwnFamily(ids, this.rights, this.trx)
    await checkNames([{ ...shape, pupilId }], ids, this.trx)
    return { incidentId, occurrenceId: incident.occurrenceId }
  }

  private async checkIncidentNames(
    pupilId: string,
    incidentId: string | null,
    shape: MeasureShape
  ) {
    if (!incidentId) return
    await Incident.query({ client: this.trx }).where('id', incidentId).forUpdate()
    const people = await peopleOf(incidentId, this.trx)
    await checkNames(
      [{ ...shape, pupilId }],
      people.map((one) => one.pupilId),
      this.trx
    )
  }
}
