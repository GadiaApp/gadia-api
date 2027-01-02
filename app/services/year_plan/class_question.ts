import { randomUUID } from 'node:crypto'
import {
  CLASS_PRIORITIES,
  CLASS_TRAITS,
  type ClassPriority,
  type ClassSettingContent,
  type ClassTrait,
  type PlannedPupil,
} from '#contracts/class_plan'
import type { SolverClasses, SolverClassesRequest } from '#contracts/solver'
import { InvalidGrid } from '#exceptions/solver_exceptions'
import type { WishKind } from '#models/placement_wish'
import type { TraitValues } from '#services/year_plan/trait_counts'

interface Pair {
  kind: WishKind
  pupilIds: [string, string]
}

type Question = Omit<SolverClassesRequest, 'settings'>

const KINDS = { never: 'keepApart', apart: 'preferApart', together: 'preferTogether' } as const

type Trait = NonNullable<SolverClassesRequest['traits']>[number]

const isTrait = (code: ClassPriority): code is ClassTrait =>
  (CLASS_TRAITS as readonly string[]).includes(code)

const CRITERIA: Record<Exclude<ClassPriority, ClassTrait>, string> = {
  options: 'options',
  apart: 'apart',
  together: 'together',
  behaviour: 'bands',
  sizes: 'sizes',
}

/**
 * Gives a new name to each thing, for one question only
 */
function rename(ids: string[]) {
  const names = new Map(ids.map((id) => [id, randomUUID() as string]))
  return { nameOf: (id: string) => names.get(id)!, has: (id: string) => names.has(id), names }
}

/**
 * Says a level in the words of the solver, then reads its answer. No name, no reason and no fact
 * leaves: a pupil is a number drawn for this question, with a band from 0 to 2, and a trait is a
 * number with the pupils who share it.
 */
export default class ClassQuestion {
  private readonly classes
  private readonly students
  private readonly subjects

  constructor(
    private setting: ClassSettingContent,
    private pupils: PlannedPupil[],
    private pairs: Pair[],
    private bandOf: (pupilId: string) => number | null,
    private trainings: { id: string; trainingIds: string[] }[] = [],
    private traits: Partial<Record<ClassTrait, TraitValues>> = {}
  ) {
    this.classes = rename(setting.classes.map(({ classId }) => classId))
    this.students = rename(pupils.map(({ id }) => id))
    const subjectIds = pupils.flatMap((one) => [...one.subjectIds, ...one.optionIds])
    const ruled = setting.rules.map((rule) => rule.subjectId)
    this.subjects = rename([...subjectIds, ...ruled, ...this.listMixed()])
  }

  ask(): Question {
    const { classes, students, subjects, setting, pupils } = this
    const names = (ids: string[]) => ids.map((id) => subjects.nameOf(id))
    const { traits, priorities } = this.sortPriorities()
    return {
      classes: setting.classes.map(({ classId, maxSize }) => ({
        id: classes.nameOf(classId),
        capacity: maxSize,
        optionIds: names(this.optionsOf(classId)),
      })),
      students: pupils.map(({ id, classId, isKept, subjectIds, optionIds }) => ({
        id: students.nameOf(id),
        optionIds: names([...optionIds, ...this.trainingOf(id)]),
        electiveIds: names(subjectIds),
        band: this.matters('behaviour') ? this.bandOf(id) : null,
        lockedClassId: isKept && classId ? classes.nameOf(classId) : null,
      })),
      pairs: this.pairs
        .filter(({ pupilIds }) => pupilIds.every((id) => students.has(id)))
        .filter(({ kind }) => kind === 'never' || this.matters(kind))
        .map(({ kind, pupilIds: [one, other] }) => ({
          kind: KINDS[kind],
          studentIds: [students.nameOf(one), students.nameOf(other)],
        })),
      gatherings: setting.rules.flatMap(({ subjectId, maxClasses }) =>
        maxClasses ? [{ optionId: subjects.nameOf(subjectId), maxClasses }] : []
      ),
      maxElectives: setting.maxElectives,
      ...(traits.length > 0 && { traits }),
      priorities,
    }
  }

  private matters(code: ClassPriority) {
    return this.setting.priorities.includes(code)
  }

  /**
   * Gives a place to each trait that matters. The options to spread come just after the other
   * options. The solver wants every criterion: those that do not matter come last, with nothing
   * to count.
   */
  private sortPriorities() {
    const { setting } = this
    const traits: Trait[] = []
    const add = (kind: Trait['kind'], sets: string[][]) => {
      const known = sets.filter((set) => set.length > 0)
      if (known.length === 0) return []
      const id = randomUUID() as string
      traits.push({ id, kind, sets: known })
      return [{ traitId: id }]
    }
    const spreadOptions = setting.rules
      .filter(({ isSpread }) => isSpread)
      .map(({ subjectId }) => this.listWith((one) => one.optionIds.includes(subjectId)))
    const active = setting.priorities.flatMap((code) => {
      if (isTrait(code)) {
        const kind = setting.gathered.includes(code) ? 'gather' : 'spread'
        return add(kind, this.listSets(this.traits[code] ?? new Map()))
      }
      return [CRITERIA[code], ...(code === 'options' ? add('spread', spreadOptions) : [])]
    })
    const idle = CLASS_PRIORITIES.filter((code) => !this.matters(code))
    return { traits, priorities: [...active, ...idle.map((code) => CRITERIA[code])] }
  }

  private listSets(values: TraitValues) {
    const known = new Set(this.pupils.flatMap(({ id }) => values.get(id) ?? []))
    return [...known].map((value) => this.listWith(({ id }) => !!values.get(id)?.includes(value)))
  }

  private listWith(isWanted: (pupil: PlannedPupil) => boolean) {
    return this.pupils.filter(isWanted).map(({ id }) => this.students.nameOf(id))
  }

  /**
   * Gives their class to the pupils. An answer that does not fit what was asked is refused.
   */
  read({ placements }: SolverClasses): PlannedPupil[] {
    const classes = new Map([...this.classes.names].map(([id, name]) => [name, id]))
    const found = new Map(placements.map((one) => [one.studentId, classes.get(one.classId)]))
    const isKnown = placements.every(({ studentId, classId }) => {
      const isStudent = [...this.students.names.values()].includes(studentId)
      return isStudent && classes.has(classId)
    })
    const placed = this.pupils.map((pupil) => ({
      ...pupil,
      classId: found.get(this.students.nameOf(pupil.id)) ?? null,
    }))
    const isMoved = this.pupils.some(
      ({ isKept, classId }, rank) => isKept && classId && placed[rank].classId !== classId
    )
    if (!isKnown || found.size < placements.length || isMoved) throw new InvalidGrid()
    return placed
  }

  /**
   * The trainings that some of these classes do not take. The solver sees them as options: it only
   * puts a pupil where all their options are.
   */
  private listMixed() {
    const wanted = new Set(this.pupils.flatMap(({ trainingId }) => trainingId ?? []))
    const here = new Set(this.setting.classes.map(({ classId }) => classId))
    const limited = this.trainings.filter((one) => here.has(one.id) && one.trainingIds.length > 0)
    return [...wanted].filter((id) => limited.some((one) => !one.trainingIds.includes(id)))
  }

  private trainingOf(pupilId: string) {
    const id = this.pupils.find((one) => one.id === pupilId)?.trainingId
    return id && this.subjects.has(id) ? [id] : []
  }

  private optionsOf(classId: string) {
    const closed = new Set(
      this.setting.rules
        .filter(({ classIds }) => classIds.length > 0 && !classIds.includes(classId))
        .map(({ subjectId }) => subjectId)
    )
    const own = this.trainings.find(({ id }) => id === classId)?.trainingIds ?? []
    if (own.length > 0) for (const id of this.listMixed()) if (!own.includes(id)) closed.add(id)
    return [...this.subjects.names.keys()].filter((id) => !closed.has(id))
  }
}
