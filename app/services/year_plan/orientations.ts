import { randomUUID } from 'node:crypto'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { OrientationStage } from '#contracts/orientation'
import type { Grant } from '#contracts/rights'
import { ReferenceNotFound, StructureNotFound } from '#exceptions/structure_exceptions'
import { OrientationDecided, TrainingWithoutElectives } from '#exceptions/year_plan_exceptions'
import Level from '#models/level'
import OrientationDecision from '#models/orientation_decision'
import OrientationRequest from '#models/orientation_request'
import PupilChoice from '#models/pupil_choice'
import PupilTraining from '#models/pupil_training'
import SchoolYear from '#models/school_year'
import Subject from '#models/subject'
import Training from '#models/training'
import { bulkInsert } from '#services/bulk_insert'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { findResult, type Requested } from '#services/year_plan/orientation_result'
import { lockOwnPupils } from '#services/year_plan/own_pupils'

type Log = (target: Target, grants: Grant[]) => Promise<void>

async function mapTrainings(trx: TransactionClientContract) {
  const trainings = await Training.query({ client: trx })
  return new Map(trainings.map((one) => [one.id, one]))
}

type Asked = Pick<Requested, 'levelId' | 'trainingId' | 'subjectIds'>

const MOST_RANKS = 10

const askedOf = ({ levelId, trainingId, subjectIds }: Asked): Asked => ({
  levelId,
  trainingId,
  subjectIds,
})

async function readRequests(schoolYearId: string, client?: QueryClientContract, ids?: string[]) {
  const query = OrientationRequest.query({ client })
    .where({ schoolYearId })
    .preload('subjects')
    .orderBy('rank')
  if (ids) query.whereIn('pupilId', ids)
  const rows = await query
  return Map.groupBy(
    rows.map(({ id, pupilId, stage, rank, levelId, trainingId, subjects }) => ({
      ...{ id, pupilId, stage, rank, levelId, trainingId },
      subjectIds: subjects.map((one) => one.id),
    })),
    ({ pupilId }) => pupilId
  )
}

async function readDecisions(schoolYearId: string, client?: QueryClientContract) {
  const rows = await OrientationDecision.query({ client }).where({ schoolYearId })
  return new Map(rows.map(({ pupilId, trainingId }) => [pupilId, trainingId]))
}

/**
 * What the pupils in reach ask for a year, and what the school decided
 */
export async function readOrientations(yearId: string, rights: Rights) {
  if (!(await SchoolYear.find(yearId))) throw new StructureNotFound()
  const requests = await readRequests(yearId)
  const decisions = await readDecisions(yearId)
  const ids = [...new Set([...requests.keys(), ...decisions.keys()])]
  const grants = await rights.explainEach('pupil.enrol', ids)
  return ids
    .filter((id) => grants.has(id))
    .map((id) => {
      const own = requests.get(id) ?? []
      const ofStage = (stage: OrientationStage) =>
        own.filter((one) => one.stage === stage).map(askedOf)
      return {
        id,
        intentions: ofStage('intention'),
        finals: ofStage('final'),
        decidedId: decisions.get(id) ?? null,
      }
    })
}

/**
 * Writes again the one result that the groups and the classes read.
 */
async function settle(schoolYearId: string, pupilIds: string[], trx: TransactionClientContract) {
  const requests = await readRequests(schoolYearId, trx, pupilIds)
  const decisions = await readDecisions(schoolYearId, trx)
  const trainings = await mapTrainings(trx)
  for (const model of [PupilChoice, PupilTraining])
    await model
      .query({ client: trx })
      .where('schoolYearId', schoolYearId)
      .whereIn('pupilId', pupilIds)
      .delete()
  const results = pupilIds.flatMap((pupilId) => {
    const own = requests.get(pupilId) ?? []
    const result = findResult(own, decisions.get(pupilId) ?? null, trainings)
    return result ? [{ id: randomUUID(), pupilId, ...result }] : []
  })
  const trained = results.flatMap(({ pupilId, trainingId }) =>
    trainingId ? [{ id: randomUUID(), schoolYearId, pupilId, trainingId }] : []
  )
  await bulkInsert(PupilTraining, trained, trx)
  const chosen = results.filter(({ subjectIds }) => subjectIds.length > 0)
  await bulkInsert(
    PupilChoice,
    chosen.map(({ id, pupilId, levelId }) => ({ id, schoolYearId, pupilId, levelId })),
    trx
  )
  const links = chosen.flatMap(({ id, subjectIds }) =>
    subjectIds.map((subjectId) => ({ pupil_choice_id: id, subject_id: subjectId }))
  )
  if (links.length > 0) await trx.table('pupil_choice_subjects').multiInsert(links)
}

/**
 * Replaces all that some pupils ask at a stage.
 */
async function replaceRequests(
  schoolYearId: string,
  stage: OrientationStage,
  asked: Map<string, readonly Asked[]>,
  trx: TransactionClientContract
) {
  await OrientationRequest.query({ client: trx })
    .where({ schoolYearId, stage })
    .whereIn('pupilId', [...asked.keys()])
    .delete()
  const rows = [...asked].flatMap(([pupilId, list]) =>
    list.slice(0, MOST_RANKS).map((one, index) => ({
      ...{ id: randomUUID(), schoolYearId, pupilId, stage, rank: index + 1 },
      ...askedOf(one),
    }))
  )
  await bulkInsert(
    OrientationRequest,
    rows.map(({ subjectIds: _subjectIds, ...row }) => row),
    trx
  )
  const links = rows.flatMap(({ id, subjectIds }) =>
    subjectIds.map((subjectId) => ({ orientation_request_id: id, subject_id: subjectId }))
  )
  if (links.length > 0) await trx.table('orientation_request_subjects').multiInsert(links)
}

async function checkRequests(requests: Asked[], trx: TransactionClientContract) {
  const levelIds = [...new Set(requests.map(({ levelId }) => levelId))]
  const levels = await Level.query({ client: trx }).whereIn('id', levelIds)
  const subjectIds = [...new Set(requests.flatMap((one) => one.subjectIds))]
  const subjects = await Subject.query({ client: trx }).whereIn('id', subjectIds)
  const trainings = await mapTrainings(trx)
  const isKnown = ({ levelId, trainingId }: Asked) =>
    trainingId === null || trainings.get(trainingId)?.levelId === levelId
  const isWhole = levels.length === levelIds.length && subjects.length === subjectIds.length
  if (!isWhole || !requests.every(isKnown)) throw new ReferenceNotFound()
  const isRefused = (one: Asked) =>
    one.subjectIds.length > 0 && trainings.get(one.trainingId ?? '')?.hasElectives === false
  if (requests.some(isRefused)) throw new TrainingWithoutElectives()
}

const logAll = async (grants: Map<string, Grant>, log: Log) => {
  for (const [id, grant] of grants) await log({ kind: 'pupil', id }, [grant])
}

/**
 * Writes what several pupils ask at a stage, in place of what they asked before at the same one.
 */
export async function writeRequests(
  yearId: string,
  input: { pupilIds: string[]; stage: OrientationStage; requests: Asked[] },
  rights: Rights,
  trx: TransactionClientContract,
  log: Log
) {
  const { pupilIds, stage, requests } = input
  const year = await lockOpenYear(yearId, trx)
  await checkRequests(requests, trx)
  const grants = await lockOwnPupils(pupilIds, rights, trx)
  await replaceRequests(year.id, stage, new Map(pupilIds.map((id) => [id, requests])), trx)
  await settle(year.id, pupilIds, trx)
  await logAll(grants, log)
}

/**
 * Takes the intentions of some pupils as their final requests. Those who already have final ones,
 * or no intention, do not change.
 */
export async function confirmIntentions(
  yearId: string,
  { pupilIds }: { pupilIds: string[] },
  rights: Rights,
  trx: TransactionClientContract,
  log: Log
) {
  const year = await lockOpenYear(yearId, trx)
  const grants = await lockOwnPupils(pupilIds, rights, trx)
  const known = await readRequests(year.id, trx, pupilIds)
  const confirmed = [...known].filter(([, own]) => own.every(({ stage }) => stage === 'intention'))
  await replaceRequests(year.id, 'final', new Map(confirmed), trx)
  await settle(
    year.id,
    confirmed.map(([id]) => id),
    trx
  )
  await logAll(grants, log)
}

/**
 * Writes the training that the school decided, or takes the decision back.
 */
export async function decideOrientations(
  yearId: string,
  { pupilIds, trainingId }: { pupilIds: string[]; trainingId: string | null },
  rights: Rights,
  trx: TransactionClientContract,
  log: Log
) {
  const year = await lockOpenYear(yearId, trx)
  if (trainingId && !(await Training.find(trainingId, { client: trx })))
    throw new ReferenceNotFound()
  const grants = await lockOwnPupils(pupilIds, rights, trx, 'placement.prepare')
  await OrientationDecision.query({ client: trx })
    .where('schoolYearId', year.id)
    .whereIn('pupilId', pupilIds)
    .delete()
  if (trainingId) {
    const rows = pupilIds.map((pupilId) => ({
      ...{ id: randomUUID(), schoolYearId: year.id, pupilId, trainingId },
    }))
    await bulkInsert(OrientationDecision, rows, trx)
  }
  await settle(year.id, pupilIds, trx)
  await logAll(grants, log)
}

/**
 * A training is not changed from the wishes once the school has decided.
 */
export async function refuseDecided(
  schoolYearId: string,
  pupilIds: string[],
  trx: TransactionClientContract
) {
  const decided = await OrientationDecision.query({ client: trx })
    .where({ schoolYearId })
    .whereIn('pupilId', pupilIds)
    .first()
  if (decided) throw new OrientationDecided()
}

/**
 * After a training was given at once to some pupils: it becomes their first final request, before
 * the other ones. Without a training, only the electives of the first one stay.
 */
export async function rememberTraining(
  schoolYearId: string,
  pupilIds: string[],
  training: Pick<Training, 'id' | 'levelId' | 'hasElectives'> | null,
  trx: TransactionClientContract
) {
  const known = await readRequests(schoolYearId, trx, pupilIds)
  const asked = pupilIds.map((id) => {
    const finals = (known.get(id) ?? []).filter(({ stage }) => stage === 'final').map(askedOf)
    if (!training) {
      const [first, ...others] = finals
      const kept = first && first.subjectIds.length > 0 ? [{ ...first, trainingId: null }] : []
      return [id, [...kept, ...others]] as const
    }
    const same = finals.find(({ trainingId }) => trainingId === training.id)
    const unnamed = finals.find(({ trainingId }) => trainingId === null)
    const subjectIds = training.hasElectives ? ((same ?? unnamed)?.subjectIds ?? []) : []
    const others = finals.filter((one) => one !== same && one !== unnamed)
    const first = { levelId: training.levelId, trainingId: training.id, subjectIds }
    return [id, [first, ...others]] as const
  })
  await replaceRequests(schoolYearId, 'final', new Map(asked), trx)
}

/**
 * After electives were given at once to some pupils: they go to the request of the training that
 * counts, or to the first one. A pupil who has nothing left loses a request without any training.
 */
export async function rememberChoices(
  schoolYearId: string,
  pupilIds: string[],
  trx: TransactionClientContract
) {
  const known = await readRequests(schoolYearId, trx, pupilIds)
  const choices = await PupilChoice.query({ client: trx })
    .where({ schoolYearId })
    .whereIn('pupilId', pupilIds)
    .preload('subjects')
  const trained = await PupilTraining.query({ client: trx })
    .where({ schoolYearId })
    .whereIn('pupilId', pupilIds)
  const choiceOf = new Map(choices.map((one) => [one.pupilId, one]))
  const trainingOf = new Map(trained.map((one) => [one.pupilId, one.trainingId]))
  const asked = pupilIds.map((id) => {
    const finals = (known.get(id) ?? []).filter(({ stage }) => stage === 'final').map(askedOf)
    const [choice, trainingId] = [choiceOf.get(id), trainingOf.get(id) ?? null]
    const subjectIds = choice?.subjects.map((one) => one.id) ?? []
    const target = finals.find((one) => one.trainingId === trainingId) ?? null
    const levelId = choice?.levelId ?? target?.levelId
    if (!levelId) return [id, finals] as const
    const written = { levelId, trainingId, subjectIds }
    const list = target ? finals.map((one) => (one === target ? written : one)) : [written]
    return [id, list.filter((one) => one.trainingId || one.subjectIds.length > 0)] as const
  })
  await replaceRequests(schoolYearId, 'final', new Map(asked), trx)
}
