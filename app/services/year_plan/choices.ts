import { randomUUID } from 'node:crypto'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { ReferenceNotFound, StructureNotFound } from '#exceptions/structure_exceptions'
import { TrainingWithoutElectives } from '#exceptions/year_plan_exceptions'
import Level from '#models/level'
import PupilChoice from '#models/pupil_choice'
import SchoolYear from '#models/school_year'
import PupilTraining from '#models/pupil_training'
import Subject from '#models/subject'
import Training from '#models/training'
import { bulkInsert } from '#services/bulk_insert'
import { schoolTime, today } from '#services/calendar'
import { readNextLevels } from '#services/next_levels'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { rememberChoices } from '#services/year_plan/orientations'
import { readOptions } from '#services/year_plan/options'
import { lockOwnPupils } from '#services/year_plan/own_pupils'
import { readPlannedTrainings } from '#services/year_plan/planned_trainings'
import { withoutDeparture } from '#services/year_preparation'
import { readPlacements } from '#services/year_placements'

interface ChoiceInput {
  pupilIds: string[]
  levelId: string

  /**
   * Empty to forget the choice of these pupils
   */
  subjectIds: string[]
}

/**
 * What only serves to prepare the classes and the groups has no use once the year has started
 */
const PLANS_KEPT_FOR = { days: 30 }

/**
 * The pupils who can be in a year, with the level where they go, what they chose for it, their
 * options and their languages
 */
export async function readChoices(yearId: string, rights: Rights) {
  const year = await SchoolYear.find(yearId)
  if (!year) throw new StructureNotFound()
  const placements = await readPlacements(yearId, rights)
  const options = await readOptions(year, rights.day)
  const levels = await readNextLevels(year, rights.day, db.connection())
  const trainings = await readPlannedTrainings(year, rights.day, db.connection())
  const rows = await PupilChoice.query().where('schoolYearId', yearId).preload('subjects')
  const known = new Map(rows.map((row) => [row.pupilId, row]))
  return placements.map((pupil) => {
    const row = known.get(pupil.id)
    const choice = row && {
      levelId: row.levelId,
      subjectIds: row.subjects.map(({ id }) => id),
    }
    return {
      ...pupil,
      levelId: levels.get(pupil.id) ?? null,
      training: trainings.get(pupil.id) ?? null,
      choice: choice ?? null,
      optionIds: options.get(pupil.id) ?? [],
    }
  })
}

/**
 * Who chose something at a level, without those who leave the school, nor those whose training has
 * no electives
 */
export async function choicesOf(
  yearId: string,
  levelId: string,
  client: QueryClientContract = db.connection()
) {
  const year = await SchoolYear.findOrFail(yearId, { client })
  const trainings = await readPlannedTrainings(year, today(), client)
  const choices = await PupilChoice.query({ client })
    .where({ schoolYearId: yearId, levelId })
    .where((stays) => withoutDeparture(stays, 'pupil_id'))
    .preload('subjects')
    .preload('pupil')
    .orderBy('pupilId')
  return choices.filter(({ pupilId }) => trainings.get(pupilId)?.hasElectives ?? true)
}

/**
 * A pupil goes to one level: the training noted for another one no longer has a meaning.
 */
async function forgetOtherTrainings(
  schoolYearId: string,
  pupilIds: string[],
  levelId: string,
  trx: TransactionClientContract
) {
  await PupilTraining.query({ client: trx })
    .where({ schoolYearId })
    .whereIn('pupilId', pupilIds)
    .whereNotIn('trainingId', Training.query({ client: trx }).where({ levelId }).select('id'))
    .delete()
}

async function checkTrainings(
  year: SchoolYear,
  pupilIds: string[],
  levelId: string,
  { day }: Rights,
  trx: TransactionClientContract
) {
  const levels = await readNextLevels(year, day, trx)
  const trainings = await readPlannedTrainings(year, day, trx)
  const isRefused = (id: string) =>
    levels.get(id) === levelId && trainings.get(id)?.hasElectives === false
  if (pupilIds.some(isRefused)) throw new TrainingWithoutElectives()
}

/**
 * Writes the same choice for several pupils, in place of the former one. Nobody does it for
 * their own family.
 */
export async function writeChoices(
  yearId: string,
  { pupilIds, levelId, subjectIds }: ChoiceInput,
  rights: Rights,
  trx: TransactionClientContract,
  log: (target: Target, grants: Grant[]) => Promise<void>
) {
  const year = await lockOpenYear(yearId, trx)
  const level = await Level.find(levelId, { client: trx })
  const subjects = await Subject.query({ client: trx }).whereIn('id', subjectIds)
  if (!level || subjects.length < subjectIds.length) throw new ReferenceNotFound()

  const grants = await lockOwnPupils(pupilIds, rights, trx)
  await forgetOtherTrainings(year.id, pupilIds, levelId, trx)
  if (subjectIds.length > 0) await checkTrainings(year, pupilIds, levelId, rights, trx)

  await PupilChoice.query({ client: trx })
    .where('schoolYearId', year.id)
    .whereIn('pupilId', pupilIds)
    .delete()
  if (subjectIds.length > 0) {
    const rows = pupilIds.map((pupilId) => ({
      ...{ id: randomUUID(), schoolYearId: year.id, levelId, pupilId },
    }))
    await bulkInsert(PupilChoice, rows, trx)
    const links = rows.flatMap(({ id }) =>
      subjectIds.map((subjectId) => ({ pupil_choice_id: id, subject_id: subjectId }))
    )
    await trx.table('pupil_choice_subjects').multiInsert(links)
  }
  await rememberChoices(year.id, pupilIds, trx)
  for (const [id, grant] of grants) await log({ kind: 'pupil', id }, [grant])
}

/**
 * Erases the choices of the years that are over, the proposals that came to nothing, and what the
 * school wanted for some pupils.
 */
export async function purgeChoices(now: DateTime = DateTime.now()) {
  const { day } = schoolTime(undefined, now)
  const limit = DateTime.fromISO(day).minus(PLANS_KEPT_FOR).toISODate()!
  const yearsBefore = (column: string, until: string) =>
    db.from('school_years').where(column, '<', until).select('id')
  const eraseOver = async (table: string) =>
    Number(await db.from(table).whereIn('school_year_id', yearsBefore('ends_on', day)).delete())
  const eraseStarted = async (table: string) =>
    Number(await db.from(table).whereIn('school_year_id', yearsBefore('starts_on', limit)).delete())
  return {
    choices: await eraseOver('pupil_choices'),
    options: await eraseOver('pupil_options'),
    trainings: await eraseOver('pupil_trainings'),
    requests: await eraseOver('orientation_requests'),
    decisions: await eraseOver('orientation_decisions'),
    plans: await eraseStarted('elective_plans'),
    classPlans: await eraseStarted('class_plans'),
    wishes: await eraseStarted('placement_wishes'),
    forms: await eraseStarted('forms'),
  }
}
