import { randomUUID } from 'node:crypto'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import PupilChoice from '#models/pupil_choice'
import PupilTraining from '#models/pupil_training'
import type SchoolYear from '#models/school_year'
import Training from '#models/training'
import { bulkInsert } from '#services/bulk_insert'
import { dayWithin } from '#services/calendar'
import { readNextLevels } from '#services/next_levels'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { refuseDecided, rememberTraining } from '#services/year_plan/orientations'
import { lockOwnPupils } from '#services/year_plan/own_pupils'
import { findFormerYear } from '#services/year_preparation'

export interface PlannedTraining {
  id: string
  hasElectives: boolean

  /**
   * Nobody said it and the former class does not tell it: this is the usual one of the level
   */
  isGuessed: boolean
}

/**
 * The training that the class of each pupil has, for the classes that have a single one
 */
async function readClassTrainings(yearId: string, day: string, client: QueryClientContract) {
  const { rows } = await client.rawQuery(
    `select e.pupil_id, min(cast(gt.training_id as text)) as training_id
     from enrolments e
     join groups g on g.id = e.group_id and g.kind = 'class' and g.school_year_id = :year
     join group_trainings gt on gt.group_id = g.id
     where e.starts_on <= :day and (e.ends_on is null or e.ends_on >= :day)
     group by e.pupil_id having count(*) = 1`,
    { year: yearId, day }
  )
  return new Map<string, string>(rows.map((row: any) => [row.pupil_id, row.training_id]))
}

/**
 * What each pupil follows in a year, among the trainings of their level: the one of their class,
 * or the one that somebody noted, or the one that comes after that of their former class, or else
 * the usual one. A pupil whose level has no training is left out.
 */
export async function readPlannedTrainings(
  year: SchoolYear,
  day: string,
  client: QueryClientContract
): Promise<Map<string, PlannedTraining>> {
  const trainings = await Training.query({ client })
  if (trainings.length === 0) return new Map()
  const byId = new Map(trainings.map((one) => [one.id, one]))
  const usual = new Map(trainings.flatMap((one) => (one.isDefault ? [[one.levelId, one]] : [])))
  const levels = await readNextLevels(year, day, client)
  const former = await findFormerYear(year, day)
  const present = await readClassTrainings(year.id, dayWithin(year, day), client)
  const before = former ? await readClassTrainings(former.id, former.day, client) : new Map()
  const noted = await PupilTraining.query({ client }).where('schoolYearId', year.id)
  const chosen = new Map(noted.map(({ pupilId, trainingId }) => [pupilId, trainingId]))

  const planned = new Map<string, PlannedTraining>()
  for (const [pupilId, levelId] of levels) {
    const last = byId.get(before.get(pupilId))
    const ids = [present.get(pupilId), chosen.get(pupilId), last?.nextId, last?.id]
    const known = ids
      .map((id) => (id ? byId.get(id) : undefined))
      .find((one) => one?.levelId === levelId)
    const training = known ?? usual.get(levelId)
    if (!training) continue
    const { id, hasElectives } = training
    planned.set(pupilId, { id, hasElectives, isGuessed: !known })
  }
  return planned
}

/**
 * Notes the training of several pupils. What they chose for another level, or for a training
 * without electives, no longer has a meaning.
 */
export async function writePupilTrainings(
  yearId: string,
  { pupilIds, trainingId }: { pupilIds: string[]; trainingId: string | null },
  rights: Rights,
  trx: TransactionClientContract,
  log: (target: Target, grants: Grant[]) => Promise<void>
) {
  const year = await lockOpenYear(yearId, trx)
  const training = trainingId ? await Training.find(trainingId, { client: trx }) : null
  if (trainingId && !training) throw new ReferenceNotFound()
  const grants = await lockOwnPupils(pupilIds, rights, trx)
  const ofPupils = { schoolYearId: year.id }
  await refuseDecided(year.id, pupilIds, trx)
  await PupilTraining.query({ client: trx }).where(ofPupils).whereIn('pupilId', pupilIds).delete()
  if (training) {
    const rows = pupilIds.map((pupilId) => ({
      ...{ id: randomUUID(), ...ofPupils, pupilId, trainingId: training.id },
    }))
    await bulkInsert(PupilTraining, rows, trx)
    const choices = PupilChoice.query({ client: trx }).where(ofPupils).whereIn('pupilId', pupilIds)
    if (training.hasElectives) choices.whereNot('levelId', training.levelId)
    await choices.delete()
  }
  await rememberTraining(year.id, pupilIds, training, trx)
  for (const [id, grant] of grants) await log({ kind: 'pupil', id }, [grant])
}
