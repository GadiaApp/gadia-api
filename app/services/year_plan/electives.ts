import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author, Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { SolverIncompatible } from '#exceptions/solver_exceptions'
import {
  ChangedMeanwhile,
  NameTaken,
  ReferenceNotFound,
  StructureNotFound,
} from '#exceptions/structure_exceptions'
import { ElectivesBlocked, MoveRefused, SizesRefused } from '#exceptions/year_plan_exceptions'
import Course from '#models/course'
import ElectiveOffer from '#models/elective_offer'
import ElectivePlan from '#models/elective_plan'
import ElectiveSetting from '#models/elective_setting'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Level from '#models/level'
import type PupilChoice from '#models/pupil_choice'
import Subject from '#models/subject'
import CourseManager from '#services/course_manager'
import EnrolmentManager from '#services/enrolment_manager'
import { byName, describeName } from '#services/names'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { oneAtATime } from '#services/solver/one_at_a_time'
import { lockRow } from '#services/structure_change'
import { choicesOf } from '#services/year_plan/choices'
import ElectiveQuestion, {
  type ElectiveContent,
  isSound,
  markOf,
  nameGroups,
} from '#services/year_plan/elective_groups'

interface SettingInput {
  /**
   * 0 when nothing is set yet
   */
  version: number
  blocks: number
  offers: { subjectId: string; minSize: number; maxSize: number; maxTogether: number }[]
}

const MOST_MILLISECONDS = 5000
const MOST_SEEDS = 2 ** 31

const findSetting = (schoolYearId: string, levelId: string, client?: TransactionClientContract) =>
  ElectiveSetting.query({ client }).where({ schoolYearId, levelId }).preload('offers').first()

const subjectsOf = ({ pupilId, subjects }: PupilChoice) => ({
  id: pupilId,
  subjectIds: subjects.map(({ id }) => id),
})

/**
 * How the groups of a level are made, and those that are proposed
 */
export async function readElectives(schoolYearId: string, levelId: string) {
  const setting = await findSetting(schoolYearId, levelId)
  const plan = await ElectivePlan.query().where({ schoolYearId, levelId }).first()
  const choices = await choicesOf(schoolYearId, levelId)
  const chosen = choices.map(subjectsOf)
  return {
    version: setting?.version ?? 0,
    blocks: setting?.blocks ?? null,
    offers: (setting?.offers ?? []).map(({ subjectId, minSize, maxSize, maxTogether }) => ({
      ...{ subjectId, minSize, maxSize, maxTogether },
    })),
    pupils: choices.map(({ pupil }) => describeName(pupil)).toSorted(byName),
    choices: chosen,
    plan: plan && {
      ...{ id: plan.id, version: plan.version, ...plan.content },
      isOutdated: markOf(plan.content.pupils) !== markOf(chosen),
    },
  }
}

export async function writeSetting(
  yearId: string,
  levelId: string,
  { version, blocks, offers }: SettingInput,
  trx: TransactionClientContract
) {
  if (offers.some(({ minSize, maxSize }) => minSize > maxSize)) throw new SizesRefused()
  const year = await lockOpenYear(yearId, trx)
  if (!(await Level.find(levelId, { client: trx }))) throw new ReferenceNotFound()
  const known = await findSetting(year.id, levelId, trx)
  if ((known?.version ?? 0) !== version) throw new ChangedMeanwhile()
  const setting = known ?? new ElectiveSetting().useTransaction(trx)
  await setting.merge({ schoolYearId: year.id, levelId, blocks, version: version + 1 }).save()
  await ElectiveOffer.query({ client: trx }).where('electiveSettingId', setting.id).delete()
  const rows = offers.map((offer) => ({ ...offer, electiveSettingId: setting.id }))
  await ElectiveOffer.createMany(rows, { client: trx })
  return { id: setting.id }
}

/**
 * Asks the solver for groups. Nothing is written here: the network is never used while a row is
 * locked.
 */
export const askElectives = oneAtATime(async (client, yearId: string, levelId: string) => {
  const setting = await findSetting(yearId, levelId)
  const choices = await choicesOf(yearId, levelId)
  const offered = new Set(setting?.offers.map(({ subjectId }) => subjectId))
  const chosen = choices.map(subjectsOf)
  const isOffered = chosen.every(({ subjectIds }) => subjectIds.every((id) => offered.has(id)))
  if (!setting || chosen.length === 0 || !isOffered) throw new ElectivesBlocked()

  const { preparations = [], limits } = await client.readCapabilities()
  if (!preparations.includes('electives')) throw new SolverIncompatible()
  const classes = await Enrolment.query()
    .where('kind', 'class')
    .whereIn(
      'pupilId',
      chosen.map(({ id }) => id)
    )
    .orderBy('startsOn')
  const classOf = new Map(classes.map(({ pupilId, groupId }) => [pupilId, groupId]))
  const question = new ElectiveQuestion(
    chosen.map((one) => ({ ...one, classId: classOf.get(one.id) ?? '' })),
    setting.blocks,
    setting.offers
  )
  const answer = await client.makeElectives({
    ...question.ask(),
    settings: {
      maxMilliseconds: Math.min(MOST_MILLISECONDS, limits.repairMilliseconds),
      seed: Math.floor(Math.random() * MOST_SEEDS),
    },
  })
  return question.read(answer)
})

/**
 * Keeps one proposal for a level: a new one takes the place of the former one.
 */
export async function keepPlan(
  yearId: string,
  levelId: string,
  authorId: string,
  content: ElectiveContent,
  trx: TransactionClientContract
) {
  const year = await lockOpenYear(yearId, trx)
  const where = { schoolYearId: year.id, levelId }
  await ElectivePlan.query({ client: trx }).where(where).delete()
  return ElectivePlan.create({ ...where, authorId, content, version: 1 }, { client: trx })
}

async function openPlan(id: string, version: number, trx: TransactionClientContract) {
  const found = await ElectivePlan.find(id, { client: trx })
  if (!found) throw new StructureNotFound()
  await lockOpenYear(found.schoolYearId, trx)
  const plan = await lockRow(ElectivePlan, id, trx)
  if (plan.version !== version) throw new ChangedMeanwhile()
  return plan
}

/**
 * Puts a pupil in other groups of the same subjects, or in none.
 */
export async function movePupil(
  id: string,
  { version, pupilId, groups }: { version: number; pupilId: string; groups: number[] },
  trx: TransactionClientContract
) {
  const plan = await openPlan(id, version, trx)
  const pupil = plan.content.pupils.find((one) => one.id === pupilId)
  if (!pupil) throw new ReferenceNotFound()
  const isAllowed = groups.length === 0 || isSound(plan.content.groups, { ...pupil, groups })
  if (!isAllowed) throw new MoveRefused()
  const pupils = plan.content.pupils.map((one) => (one === pupil ? { ...pupil, groups } : one))
  await plan.merge({ content: { ...plan.content, pupils }, version: version + 1 }).save()
  return { id }
}

export async function removePlan(id: string, trx: TransactionClientContract) {
  const plan = await lockRow(ElectivePlan, id, trx)
  await plan.delete()
  return { id }
}

/**
 * Makes the groups of a proposal real: their pupils, and a course without a teacher for each.
 * An empty group with the same name is used, as after the copy of a year. Nothing happens once a
 * pupil has chosen something else.
 */
export async function applyPlan(
  id: string,
  version: number,
  { rights, author }: { rights: Rights; author: Author },
  trx: TransactionClientContract,
  log: (target: Target, grants: Grant[]) => Promise<void>
) {
  const plan = await openPlan(id, version, trx)
  const { schoolYearId, levelId, content } = plan
  const choices = await choicesOf(schoolYearId, levelId, trx)
  if (markOf(choices.map(subjectsOf)) !== markOf(content.pupils)) throw new ChangedMeanwhile()

  const level = await Level.findOrFail(levelId, { client: trx })
  const subjects = await Subject.query({ client: trx })
  const shortNames = new Map(subjects.map((one) => [one.id, one.shortName]))
  const names = nameGroups(content.groups, level.name, shortNames)
  const enrolments = new EnrolmentManager(rights, trx, log)
  const courses = new CourseManager(rights, author, trx, async () => {})
  for (const [rank, { subjectId }] of content.groups.entries()) {
    const pupilIds = content.pupils.filter((one) => one.groups.includes(rank)).map((one) => one.id)
    if (pupilIds.length === 0) continue
    const group = await findEmptyGroup(schoolYearId, levelId, names[rank], trx)
    await enrolments.enrol(group.id, pupilIds)
    const taught = await Course.query({ client: trx })
      .where({ subjectId })
      .whereHas('groups', (one) => one.where('groups.id', group.id))
      .first()
    const course = { subjectId, groupIds: [group.id], weeklyMinutes: null, teachers: [] }
    if (!taught) await courses.create(schoolYearId, course)
  }
  await plan.delete()
  return { id: null }
}

async function findEmptyGroup(
  schoolYearId: string,
  levelId: string,
  name: string,
  trx: TransactionClientContract
) {
  const known = await Group.query({ client: trx })
    .where({ schoolYearId, kind: 'group' })
    .whereRaw('lower(name) = lower(?)', [name])
    .withCount('enrolments')
    .first()
  if (!known) return Group.create({ schoolYearId, kind: 'group', levelId, name }, { client: trx })
  if (Number(known.$extras.enrolments_count) > 0) throw new NameTaken()
  return known
}
