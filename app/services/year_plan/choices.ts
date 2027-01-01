import { randomUUID } from 'node:crypto'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { PersonOutOfReach } from '#exceptions/management_exceptions'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import Level from '#models/level'
import Person from '#models/person'
import PupilChoice from '#models/pupil_choice'
import Subject from '#models/subject'
import { bulkInsert } from '#services/bulk_insert'
import { schoolTime } from '#services/calendar'
import PersonScope from '#services/person_scope'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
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
 * The pupils who can be in a year, with what they chose for it
 */
export async function readChoices(yearId: string, rights: Rights) {
  const placements = await readPlacements(yearId, rights)
  const rows = await PupilChoice.query().where('schoolYearId', yearId).preload('subjects')
  const known = new Map(rows.map((row) => [row.pupilId, row]))
  return placements.map((pupil) => {
    const row = known.get(pupil.id)
    const choice = row && {
      levelId: row.levelId,
      subjectIds: row.subjects.map(({ id }) => id),
    }
    return { ...pupil, choice: choice ?? null }
  })
}

/**
 * Who chose something at a level, without those who leave the school
 */
export const choicesOf = (yearId: string, levelId: string, client?: QueryClientContract) =>
  PupilChoice.query({ client })
    .where({ schoolYearId: yearId, levelId })
    .where((stays) => withoutDeparture(stays, 'pupil_id'))
    .preload('subjects')
    .preload('pupil')
    .orderBy('pupilId')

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

  await Person.query({ client: trx }).whereIn('id', pupilIds).orderBy('id').forUpdate()
  const grants = await rights.explainEach('pupil.enrol', pupilIds, trx)
  const scope = new PersonScope(rights, trx)
  for (const id of pupilIds) {
    if (!grants.has(id)) throw new PersonOutOfReach(id)
    await scope.refuseFamily(id)
  }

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
  const choices = await db
    .from('pupil_choices')
    .whereIn('school_year_id', yearsBefore('ends_on', day))
    .delete()
  const eraseStarted = async (table: string) =>
    Number(await db.from(table).whereIn('school_year_id', yearsBefore('starts_on', limit)).delete())
  return {
    choices: Number(choices),
    plans: await eraseStarted('elective_plans'),
    wishes: await eraseStarted('placement_wishes'),
  }
}
