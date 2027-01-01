import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author, Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { SolverIncompatible } from '#exceptions/solver_exceptions'
import {
  ChangedMeanwhile,
  NameTaken,
  ReferenceNotFound,
  StructureNotFound,
} from '#exceptions/structure_exceptions'
import {
  ElectivesBlocked,
  GroupNotEmpty,
  MoveRefused,
  SizesRefused,
} from '#exceptions/year_plan_exceptions'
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
import { readPlacements } from '#services/year_placements'
import { choicesOf } from '#services/year_plan/choices'
import ElectiveQuestion, {
  type ElectiveContent,
  isSound,
  markOf,
  MOST_LETTERS,
  nameGroups,
} from '#services/year_plan/elective_groups'
import ElectivePlaces from '#services/year_plan/elective_places'

interface SettingInput {
  /**
   * 0 when nothing is set yet
   */
  version: number
  blocks: number
  offers: { subjectId: string; minSize: number; maxSize: number; maxTogether: number }[]
}

/**
 * What to do with a group of the same name that has pupils: put the others in it too, or give
 * another name to the new one
 */
export const TAKEN_ANSWERS = ['join', 'rename'] as const

type TakenAnswer = (typeof TAKEN_ANSWERS)[number]

interface TakenName {
  rank: number
  answer: TakenAnswer
}

const OTHER_END = ' bis'
const MOST_MILLISECONDS = 5000
const MOST_SEEDS = 2 ** 31

const findSetting = (schoolYearId: string, levelId: string, client?: TransactionClientContract) =>
  ElectiveSetting.query({ client }).where({ schoolYearId, levelId }).preload('offers').first()

const subjectsOf = ({ pupilId, subjects }: PupilChoice) => ({
  id: pupilId,
  subjectIds: subjects.map(({ id }) => id),
})

const sizesOf = (setting: ElectiveSetting | null) =>
  new Map((setting?.offers ?? []).map(({ subjectId, maxSize }) => [subjectId, maxSize]))

const placesOf = ({ groups, pupils }: ElectiveContent, setting: ElectiveSetting | null) =>
  new ElectivePlaces(groups, pupils, setting?.blocks ?? 0, sizesOf(setting))

async function nameAll(content: ElectiveContent, levelId: string, client?: QueryClientContract) {
  const level = await Level.findOrFail(levelId, { client })
  const subjects = await Subject.query({ client })
  const shortNames = new Map(subjects.map((one) => [one.id, one.shortName]))
  return nameGroups(content.groups, level.name, shortNames)
}

/**
 * Groups of a year that already have pupils, by their name without capitals
 */
async function countTaken(schoolYearId: string, client?: QueryClientContract) {
  const groups = await Group.query({ client })
    .where({ schoolYearId, kind: 'group' })
    .withCount('enrolments')
  const counts = groups.map((one) => [one.name.toLowerCase(), Number(one.$extras.enrolments_count)])
  return new Map(counts as [string, number][])
}

/**
 * What a proposal says to the person who reads it. "changes" are the choices that are no longer
 * those it was made from.
 */
async function describePlan(
  { id, version, content, updatedAt, schoolYearId, levelId }: ElectivePlan,
  setting: ElectiveSetting | null,
  choices: ReturnType<typeof subjectsOf>[]
) {
  const names = await nameAll(content, levelId)
  const taken = await countTaken(schoolYearId)
  const places = placesOf(content, setting)
  const now = new Map(choices.map((one) => [one.id, one.subjectIds]))
  const before = new Map(content.pupils.map((one) => [one.id, one.subjectIds]))
  const isSame = (a: string[], b: string[]) => a.toSorted().join() === b.toSorted().join()
  const changed = [...new Set([...now.keys(), ...before.keys()])].filter(
    (one) => !isSame(now.get(one) ?? [], before.get(one) ?? [])
  )
  return {
    ...{ id, version, pupils: content.pupils },
    madeAt: updatedAt.toUTC().toISO()!,
    groups: content.groups.map((group, rank) => ({
      ...group,
      name: names[rank],
      takenBy: taken.get(names[rank].toLowerCase()) ?? 0,
    })),
    unplaced: content.pupils
      .filter(({ groups }) => groups.length === 0)
      .map((pupil) => {
        const hasPlace = places.hasPlace(pupil)
        return {
          id: pupil.id,
          hasPlace,
          reason: hasPlace ? null : places.explain(pupil),
          opening: hasPlace ? null : places.suggest(pupil),
        }
      }),
    changes: changed.map((one) => ({
      id: one,
      formerIds: before.get(one) ?? [],
      subjectIds: now.get(one) ?? [],
    })),
  }
}

/**
 * How the groups of a level are made, and those that are proposed
 */
export async function readElectives(schoolYearId: string, levelId: string, rights: Rights) {
  const setting = await findSetting(schoolYearId, levelId)
  const plan = await ElectivePlan.query().where({ schoolYearId, levelId }).first()
  const choices = await choicesOf(schoolYearId, levelId)
  const chosen = choices.map(subjectsOf)
  const placements = await readPlacements(schoolYearId, rights)
  const classes = new Map(placements.map((one) => [one.id, one.formerClass?.name ?? null]))
  return {
    version: setting?.version ?? 0,
    blocks: setting?.blocks ?? null,
    offers: (setting?.offers ?? []).map(({ subjectId, minSize, maxSize, maxTogether }) => ({
      ...{ subjectId, minSize, maxSize, maxTogether },
    })),
    pupils: choices
      .map(({ pupil }) => ({
        ...describeName(pupil),
        className: classes.get(pupil.id) ?? null,
      }))
      .toSorted(byName),
    choices: chosen,
    plan: plan && (await describePlan(plan, setting, chosen)),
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

async function readQuestion(yearId: string, levelId: string) {
  const setting = await findSetting(yearId, levelId)
  const choices = await choicesOf(yearId, levelId)
  const offered = new Set(setting?.offers.map(({ subjectId }) => subjectId))
  const chosen = choices.map(subjectsOf)
  const isOffered = chosen.every(({ subjectIds }) => subjectIds.every((id) => offered.has(id)))
  if (!setting || chosen.length === 0 || !isOffered) throw new ElectivesBlocked()
  return { setting, chosen }
}

/**
 * Starts from nothing, for somebody who makes the groups by hand
 */
export async function startByHand(yearId: string, levelId: string): Promise<ElectiveContent> {
  const { chosen } = await readQuestion(yearId, levelId)
  return { groups: [], pupils: chosen.map((one) => ({ ...one, groups: [] })) }
}

/**
 * Asks the solver for groups. Nothing is written here: the network is never used while a row is
 * locked.
 */
export const askElectives = oneAtATime(async (client, yearId: string, levelId: string) => {
  const { setting, chosen } = await readQuestion(yearId, levelId)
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
 * Groups that a pupil of a proposal could have
 */
export async function listPlaces(id: string, pupilId: string) {
  const plan = await ElectivePlan.find(id)
  const pupil = plan?.content.pupils.find((one) => one.id === pupilId)
  if (!plan || !pupil) throw new StructureNotFound()
  const setting = await findSetting(plan.schoolYearId, plan.levelId)
  return placesOf(plan.content, setting).list(pupil)
}

async function rewrite(plan: ElectivePlan, content: ElectiveContent) {
  await plan.merge({ content, version: plan.version + 1 }).save()
  return { id: plan.id }
}

/**
 * Opens an empty group in a block
 */
export async function addGroup(
  id: string,
  { version, subjectId, block }: { version: number; subjectId: string; block: number },
  trx: TransactionClientContract
) {
  const plan = await openPlan(id, version, trx)
  const setting = await findSetting(plan.schoolYearId, plan.levelId, trx)
  const isKnown = sizesOf(setting).has(subjectId) && block < (setting?.blocks ?? 0)
  if (!isKnown) throw new ReferenceNotFound()
  return rewrite(plan, {
    ...plan.content,
    groups: [...plan.content.groups, { subjectId, block }],
  })
}

/**
 * Takes an empty group away. The ranks of those that follow go down by one.
 */
export async function removeGroup(
  id: string,
  { version, rank }: { version: number; rank: number },
  trx: TransactionClientContract
) {
  const plan = await openPlan(id, version, trx)
  const { groups, pupils } = plan.content
  if (!groups[rank]) throw new ReferenceNotFound()
  if (pupils.some((one) => one.groups.includes(rank))) throw new GroupNotEmpty()
  return rewrite(plan, {
    groups: groups.filter((_, index) => index !== rank),
    pupils: pupils.map((one) => ({
      ...one,
      groups: one.groups.map((index) => (index > rank ? index - 1 : index)),
    })),
  })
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
  const setting = await findSetting(plan.schoolYearId, plan.levelId, trx)
  const places = placesOf(plan.content, setting)
  const joined = groups.filter((rank) => !pupil.groups.includes(rank))
  const isAllowed =
    groups.length === 0 ||
    (isSound(plan.content.groups, { ...pupil, groups }) &&
      joined.every((rank) => !places.isFull(rank)))
  if (!isAllowed) throw new MoveRefused()
  const pupils = plan.content.pupils.map((one) => (one === pupil ? { ...pupil, groups } : one))
  return rewrite(plan, { ...plan.content, pupils })
}

export async function removePlan(id: string, trx: TransactionClientContract) {
  const plan = await lockRow(ElectivePlan, id, trx)
  await plan.delete()
  return { id }
}

/**
 * Makes the groups of a proposal real: their pupils, and a course without a teacher for each.
 * An empty group with the same name is used, as after the copy of a year. Somebody has to say what
 * to do with one that has pupils. Nothing happens once a pupil has chosen something else.
 */
export async function applyPlan(
  id: string,
  { version, taken = [] }: { version: number; taken?: TakenName[] },
  { rights, author }: { rights: Rights; author: Author },
  trx: TransactionClientContract,
  log: (target: Target, grants: Grant[]) => Promise<void>
) {
  const plan = await openPlan(id, version, trx)
  const { schoolYearId, levelId, content } = plan
  const choices = await choicesOf(schoolYearId, levelId, trx)
  if (markOf(choices.map(subjectsOf)) !== markOf(content.pupils)) throw new ChangedMeanwhile()

  const names = await nameAll(content, levelId, trx)
  const answers = new Map(taken.map(({ rank, answer }) => [rank, answer]))
  const enrolments = new EnrolmentManager(rights, trx, log)
  const courses = new CourseManager(rights, author, trx, async () => {})
  for (const [rank, { subjectId }] of content.groups.entries()) {
    const pupilIds = content.pupils.filter((one) => one.groups.includes(rank)).map((one) => one.id)
    if (pupilIds.length === 0) continue
    const group = await openNamedGroup(
      { schoolYearId, levelId, name: names[rank] },
      answers.get(rank),
      trx
    )
    const present = await Enrolment.query({ client: trx }).where('groupId', group.id)
    const known = new Set(present.map(({ pupilId }) => pupilId))
    const arriving = pupilIds.filter((one) => !known.has(one))
    if (arriving.length > 0) await enrolments.enrol(group.id, arriving)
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

interface NewGroup {
  schoolYearId: string
  levelId: string
  name: string
}

async function openNamedGroup(
  values: NewGroup,
  answer: TakenAnswer | undefined,
  trx: TransactionClientContract
) {
  const { schoolYearId, name } = values
  const find = (wanted: string) =>
    Group.query({ client: trx })
      .where({ schoolYearId, kind: 'group' })
      .whereRaw('lower(name) = lower(?)', [wanted])
      .withCount('enrolments')
      .first()
  const create = (wanted: string) =>
    Group.create({ ...values, name: wanted, kind: 'group' }, { client: trx })

  const known = await find(name)
  if (!known) return create(name)
  const isEmpty = Number(known.$extras.enrolments_count) === 0
  if (isEmpty || answer === 'join') return known
  if (answer !== 'rename') throw new NameTaken()
  const other = `${name.slice(0, MOST_LETTERS - OTHER_END.length)}${OTHER_END}`
  if (await find(other)) throw new NameTaken()
  return create(other)
}
