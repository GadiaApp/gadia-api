import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  CLASS_PRIORITIES,
  type ClassPlanContent,
  type ClassSettingContent,
  type PlannedPupil,
} from '#contracts/class_plan'
import type { Author, Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { SolverIncompatible } from '#exceptions/solver_exceptions'
import {
  ChangedMeanwhile,
  ReferenceNotFound,
  StructureNotFound,
} from '#exceptions/structure_exceptions'
import { ClassesBlocked } from '#exceptions/year_plan_exceptions'
import ClassPlan from '#models/class_plan'
import ClassSetting from '#models/class_setting'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Level from '#models/level'
import PlacementWish from '#models/placement_wish'
import SchoolYear from '#models/school_year'
import Subject from '#models/subject'
import CourseManager from '#services/course_manager'
import EnrolmentManager from '#services/enrolment_manager'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { oneAtATime } from '#services/solver/one_at_a_time'
import { lockRow } from '#services/structure_change'
import { readTaught } from '#services/subject_parts'
import { readBehaviour } from '#services/year_plan/behaviour'
import { readChoices } from '#services/year_plan/choices'
import ClassQuestion from '#services/year_plan/class_question'
import { readTraits } from '#services/year_plan/class_traits'
import { MOST_LETTERS, nameSubjects } from '#services/year_plan/elective_groups'
import { joinGroup, openCourse, openNamedGroup } from '#services/year_plan/named_groups'
import { gatherOptions } from '#services/year_plan/option_groups'
import { shareByTraining } from '#services/year_plan/training_shares'
import { countTraits } from '#services/year_plan/trait_counts'
import { readWishes } from '#services/year_plan/wishes'

interface Actor {
  rights: Rights
  author: Author
}

const USUAL_SIZE = 35
const MOST_MILLISECONDS = 5000
const MOST_SEEDS = 2 ** 31

const listClasses = (schoolYearId: string, levelId: string, client?: QueryClientContract) =>
  Group.query({ client })
    .where({ schoolYearId, levelId, kind: 'class' })
    .preload('trainings')
    .orderBy('name')

async function readLevel(yearId: string, levelId: string, rights: Rights) {
  if (!(await Level.find(levelId))) throw new StructureNotFound()
  const pupils = await readChoices(yearId, rights)
  return pupils.filter((pupil) => pupil.levelId === levelId)
}

type LevelPupil = Awaited<ReturnType<typeof readLevel>>[number]

const subjectsOf = ({ choice, optionIds, training }: LevelPupil) => ({
  subjectIds: (training?.hasElectives ?? true) ? (choice?.subjectIds ?? []) : [],
  optionIds,
  trainingId: training?.id ?? null,
})

const describeTrainings = ({ id, trainings }: Group) => ({
  id,
  trainingIds: trainings.map((one) => one.id),
})

/**
 * The setting of a level, with the classes of today: one that is new has the usual size, and what
 * has gone is left out. A setting written before the traits has none.
 */
async function readSetting(schoolYearId: string, levelId: string, client?: QueryClientContract) {
  const classes = await listClasses(schoolYearId, levelId, client)
  const row = await ClassSetting.query({ client }).where({ schoolYearId, levelId }).first()
  const sizes = new Map(row?.content.classes.map((one) => [one.classId, one.maxSize]))
  const isKnown = (id: string) => classes.some((one) => one.id === id)
  const rules = (row?.content.rules ?? [])
    .map((rule) => ({
      ...rule,
      classIds: rule.classIds.filter(isKnown),
      isSpread: rule.isSpread ?? false,
    }))
    .filter(
      ({ maxClasses, classIds, isSpread }) => isSpread || maxClasses !== null || classIds.length > 0
    )
  const content: ClassSettingContent = {
    classes: classes.map(({ id, plannedSize }) => ({
      classId: id,
      maxSize: sizes.get(id) ?? plannedSize ?? USUAL_SIZE,
    })),
    rules,
    maxElectives: row?.content.maxElectives ?? null,
    priorities: row?.content.priorities ?? [...CLASS_PRIORITIES],
    gathered: row?.content.gathered ?? [],
    planTypes: row?.content.planTypes ?? [],
  }
  return { row, classes, content }
}

const largestOf = ({ classes }: ClassSettingContent) =>
  Math.max(0, ...classes.map(({ maxSize }) => maxSize))

/**
 * Says whether the pupils of a proposal are still those of the level, with the same subjects
 */
function markOf(pupils: Omit<PlannedPupil, 'classId' | 'isKept'>[]) {
  const lines = pupils.map(({ id, subjectIds, optionIds, trainingId }) =>
    [id, trainingId ?? '', ...subjectIds.toSorted(), '/', ...optionIds.toSorted()].join(' ')
  )
  return lines.toSorted().join()
}

const isStale = (content: ClassPlanContent, pupils: LevelPupil[], classes: Group[]) =>
  markOf(content.pupils) !== markOf(pupils.map((one) => ({ id: one.id, ...subjectsOf(one) }))) ||
  content.pupils.some(({ classId }) => classId && !classes.some(({ id }) => id === classId))

/**
 * How the classes of a level are made, and those that are proposed. Only somebody who manages the
 * support plans reads how many each class has.
 */
export async function readClasses(schoolYearId: string, levelId: string, rights: Rights) {
  const pupils = await readLevel(schoolYearId, levelId, rights)
  const { row, classes, content } = await readSetting(schoolYearId, levelId)
  const ids = new Set(pupils.map(({ id }) => id))
  const wishes = await readWishes(schoolYearId, rights)
  const plan = await ClassPlan.query().where({ schoolYearId, levelId }).first()
  const byId = new Map(classes.map((one) => [one.id, one]))
  const seesPlans = rights.can('support.manage')
  return {
    version: row?.version ?? 0,
    classes: content.classes.map((one) => ({
      id: one.classId,
      name: byId.get(one.classId)!.name,
      maxSize: one.maxSize,
      trainingIds: describeTrainings(byId.get(one.classId)!).trainingIds,
    })),
    rules: content.rules,
    maxElectives: content.maxElectives,
    ...{ priorities: content.priorities, gathered: content.gathered },
    planTypes: content.planTypes,
    pupils: pupils.map(({ id, firstName, lastName, formerClass, ...pupil }) => ({
      ...{ id, firstName, lastName },
      ...{ className: formerClass?.name ?? null, ...subjectsOf({ id, ...pupil } as LevelPupil) },
    })),
    wishes: wishes
      .map(({ id, kind, pupils: pair }) => ({ id, kind, pupilIds: pair.map((one) => one.id) }))
      .filter(({ pupilIds }) => pupilIds.every((id) => ids.has(id))),
    plan: plan && {
      ...{ id: plan.id, version: plan.version },
      madeAt: plan.updatedAt.toUTC().toISO()!,
      pupils: plan.content.pupils.map(({ id, classId, isKept }) => ({ id, classId, isKept })),
      ...{ marked: plan.content.marked, isMoved: plan.content.isMoved },
      traits: (plan.content.traits ?? []).filter(
        ({ code }) => code !== 'supportPlans' || seesPlans
      ),
      isStale: isStale(plan.content, pupils, classes),
      optionGroups: gatherOptions(plan.content.pupils, largestOf(content)).map(
        ({ subjectId, classIds, pupilIds, isWholeClass }) => ({
          ...{ subjectId, classIds, isWholeClass },
          count: pupilIds.length,
        })
      ),
    },
  }
}

export async function writeClassSetting(
  yearId: string,
  levelId: string,
  { version, ...content }: ClassSettingContent & { version: number },
  trx: TransactionClientContract
) {
  const year = await lockOpenYear(yearId, trx)
  const { row, classes } = await readSetting(year.id, levelId, trx)
  if ((row?.version ?? 0) !== version) throw new ChangedMeanwhile()
  const named = [
    ...content.classes.map(({ classId }) => classId),
    ...content.rules.flatMap(({ classIds }) => classIds),
  ]
  const subjectIds = content.rules.map(({ subjectId }) => subjectId)
  const subjects = await Subject.query({ client: trx }).whereIn('id', subjectIds)
  const isKnown = named.every((id) => classes.some((one) => one.id === id))
  if (!isKnown || subjects.length < subjectIds.length) throw new ReferenceNotFound()
  const setting = row ?? new ClassSetting().useTransaction(trx)
  const values = { schoolYearId: year.id, levelId, content, version: version + 1 }
  await setting.merge(values).save()
  return { id: setting.id }
}

/**
 * The pupils to share out. Those who already have a class, and those whom somebody keeps where the
 * last proposal put them, do not move.
 */
async function readQuestion(schoolYearId: string, levelId: string, rights: Rights) {
  const pupils = await readLevel(schoolYearId, levelId, rights)
  const { classes, content: setting } = await readSetting(schoolYearId, levelId)
  if (pupils.length === 0 || classes.length === 0) throw new ClassesBlocked()
  const plan = await ClassPlan.query().where({ schoolYearId, levelId }).first()
  const former = new Map(plan?.content.pupils.map((one) => [one.id, one]))
  const isKnown = (id: string | null) => classes.some((one) => one.id === id)
  const planned: PlannedPupil[] = pupils.map((pupil) => {
    const last = former.get(pupil.id)
    const kept = last?.isKept && isKnown(last.classId) ? last.classId : null
    const classId = kept ?? pupil.nextClass?.id ?? null
    return { id: pupil.id, classId, isKept: classId !== null, ...subjectsOf(pupil) }
  })
  return { setting, pupils: planned, classes: classes.map(describeTrainings) }
}

/**
 * Starts from the pupils who already have a class, for somebody who makes the others by hand
 */
export async function startClassesByHand(
  yearId: string,
  levelId: string,
  rights: Rights
): Promise<ClassPlanContent> {
  const { pupils } = await readQuestion(yearId, levelId, rights)
  return { pupils, marked: null, isMoved: false }
}

/**
 * Asks the solver for classes. Nothing is written here: the network is never used while a row is
 * locked.
 */
export const askClasses = oneAtATime(
  async (client, yearId: string, levelId: string, rights: Rights): Promise<ClassPlanContent> => {
    const { setting, pupils, classes } = await readQuestion(yearId, levelId, rights)
    const { preparations = [], limits } = await client.readCapabilities()
    if (!preparations.includes('classes')) throw new SolverIncompatible()
    const year = await SchoolYear.findOrFail(yearId)
    const behaviour = await readBehaviour(year, rights.day)
    const traits = await readTraits(
      { year, levelId, day: rights.day },
      setting.planTypes,
      pupils.map(({ id }) => id)
    )
    const wishes = await PlacementWish.query().where('schoolYearId', yearId)
    const pairs = wishes.map(({ kind, firstPupilId, secondPupilId }) => ({
      kind,
      pupilIds: [firstPupilId, secondPupilId] as [string, string],
    }))
    const shares = shareByTraining(
      classes,
      pupils.map((one) => ({ ...one, trainingId: one.trainingId ?? null }))
    )
    const maxMilliseconds = Math.floor(
      Math.min(MOST_MILLISECONDS, limits.repairMilliseconds) / Math.max(1, shares.length)
    )
    const found = new Map<string, string | null>()
    for (const share of shares) {
      const isHere = ({ classId }: { classId: string }) => share.classIds.includes(classId)
      const question = new ClassQuestion(
        { ...setting, classes: setting.classes.filter(isHere) },
        share.pupils,
        pairs,
        (id) => behaviour.get(id)?.band ?? 0,
        classes,
        traits
      )
      const seed = Math.floor(Math.random() * MOST_SEEDS)
      const answer = await client.makeClasses({
        ...question.ask(),
        settings: { maxMilliseconds, seed },
      })
      for (const { id, classId } of question.read(answer)) found.set(id, classId)
    }
    const placed = pupils.map((one) => ({ ...one, classId: found.get(one.id) ?? null }))
    const marked = setting.classes.map(({ classId }) => ({
      classId,
      count: placed.filter((one) => one.classId === classId && behaviour.get(one.id)?.isMarked)
        .length,
    }))
    const classIds = setting.classes.map(({ classId }) => classId)
    const counts = countTraits(traits, setting.priorities, classIds, placed)
    return { pupils: placed, marked, traits: counts, isMoved: false }
  }
)

/**
 * Keeps one proposal for a level: a new one takes the place of the former one.
 */
export async function keepClassPlan(
  yearId: string,
  levelId: string,
  authorId: string,
  content: ClassPlanContent,
  trx: TransactionClientContract
) {
  const year = await lockOpenYear(yearId, trx)
  const where = { schoolYearId: year.id, levelId }
  await ClassPlan.query({ client: trx }).where(where).delete()
  return ClassPlan.create({ ...where, authorId, content, version: 1 }, { client: trx })
}

async function openPlan(id: string, version: number, trx: TransactionClientContract) {
  const found = await ClassPlan.find(id, { client: trx })
  if (!found) throw new StructureNotFound()
  await lockOpenYear(found.schoolYearId, trx)
  const plan = await lockRow(ClassPlan, id, trx)
  if (plan.version !== version) throw new ChangedMeanwhile()
  return plan
}

/**
 * Puts a pupil in another class, or in none, and says whether the next calculation leaves them
 * there. A person can go beyond what they wanted: the screen says what it breaks.
 */
export async function movePlannedPupil(
  id: string,
  {
    version,
    pupilId,
    classId,
    isKept,
  }: { version: number; pupilId: string; classId: string | null; isKept: boolean },
  trx: TransactionClientContract
) {
  const plan = await openPlan(id, version, trx)
  const { pupils, ...content } = plan.content
  const pupil = pupils.find((one) => one.id === pupilId)
  const classes = await listClasses(plan.schoolYearId, plan.levelId, trx)
  const isKnown = classId === null || classes.some((one) => one.id === classId)
  if (!pupil || !isKnown) throw new ReferenceNotFound()
  const moved = { ...pupil, classId, isKept: isKept && classId !== null }
  const next = {
    ...content,
    pupils: pupils.map((one) => (one === pupil ? moved : one)),
    isMoved: content.isMoved || classId !== pupil.classId,
  }
  await plan.merge({ content: next, version: version + 1 }).save()
  return { id: plan.id }
}

export async function removeClassPlan(id: string, trx: TransactionClientContract) {
  const plan = await lockRow(ClassPlan, id, trx)
  await plan.delete()
  return { id }
}

async function placeInClasses(
  { schoolYearId, content }: ClassPlan,
  enrolments: EnrolmentManager,
  trx: TransactionClientContract
) {
  const present = await Enrolment.query({ client: trx })
    .where('kind', 'class')
    .whereHas('group', (group) => group.where({ schoolYearId }))
    .whereIn(
      'pupilId',
      content.pupils.map(({ id }) => id)
    )
    .orderBy('startsOn')
  const current = new Map(present.map(({ pupilId, groupId }) => [pupilId, groupId]))
  const moving = content.pupils.filter(
    ({ id, classId }) => classId !== null && current.get(id) !== classId
  )
  const paths = Map.groupBy(moving, ({ id, classId }) => `${current.get(id) ?? ''} ${classId}`)
  for (const [path, pupils] of paths) {
    const [formerId, classId] = path.split(' ')
    const ids = pupils.map(({ id }) => id)
    if (formerId) await enrolments.changeClass(formerId, classId, ids)
    else await enrolments.enrol(classId, ids)
  }
}

/**
 * Puts the pupils of a proposal in their classes, then makes the groups of the options. Nothing
 * happens once a pupil, a class or an option has changed.
 */
export async function applyClassPlan(
  id: string,
  { version }: { version: number },
  { rights, author }: Actor,
  trx: TransactionClientContract,
  log: (target: Target, grants: Grant[]) => Promise<void>
) {
  const plan = await openPlan(id, version, trx)
  const { schoolYearId, levelId, content } = plan
  const pupils = await readLevel(schoolYearId, levelId, rights)
  const { classes, content: setting } = await readSetting(schoolYearId, levelId, trx)
  if (isStale(content, pupils, classes)) throw new ChangedMeanwhile()

  const enrolments = new EnrolmentManager(rights, trx, log)
  const courses = new CourseManager(rights, author, trx, async () => {})
  await placeInClasses(plan, enrolments, trx)

  const level = await Level.findOrFail(levelId, { client: trx })
  const subjects = await Subject.query({ client: trx })
  const names = nameSubjects(subjects)
  const made = gatherOptions(content.pupils, largestOf(setting))
  const groups = Map.groupBy(made, ({ subjectId }) => subjectId)
  for (const [subjectId, all] of groups) {
    const taught = await readTaught(subjectId, trx)
    const shared = all.filter(({ isWholeClass }) => !isWholeClass)
    for (const one of all) {
      if (one.isWholeClass) {
        for (const taughtId of taught)
          await openCourse(schoolYearId, one.classIds[0], taughtId, courses, trx)
        continue
      }
      const end = shared.length > 1 ? ` ${shared.indexOf(one) + 1}` : ''
      const start = `${level.shortName ?? level.name} ${names.get(subjectId)}`.slice(
        0,
        MOST_LETTERS - end.length
      )
      const values = { schoolYearId, levelId, name: `${start}${end}` }
      const group = await openNamedGroup(values, 'join', trx)
      await joinGroup(group.id, one.pupilIds, enrolments, trx)
      for (const taughtId of taught)
        await openCourse(schoolYearId, group.id, taughtId, courses, trx)
    }
  }
  await plan.delete()
  return { id: null }
}
