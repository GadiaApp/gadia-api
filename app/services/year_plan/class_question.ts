import { randomUUID } from 'node:crypto'
import type { ClassPriority, ClassSettingContent, PlannedPupil } from '#contracts/class_plan'
import type { SolverClasses, SolverClassesRequest } from '#contracts/solver'
import { InvalidGrid } from '#exceptions/solver_exceptions'
import type { WishKind } from '#models/placement_wish'

interface Pair {
  kind: WishKind
  pupilIds: [string, string]
}

type Question = Omit<SolverClassesRequest, 'settings'>

const KINDS = { never: 'keepApart', apart: 'preferApart', together: 'preferTogether' } as const

const CRITERIA: Record<ClassPriority, string> = {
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
 * leaves: a pupil is a number drawn for this question, with a band from 0 to 2.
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
    private trainings: { id: string; trainingIds: string[] }[] = []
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
        band: this.bandOf(id),
        lockedClassId: isKept && classId ? classes.nameOf(classId) : null,
      })),
      pairs: this.pairs
        .filter(({ pupilIds }) => pupilIds.every((id) => students.has(id)))
        .map(({ kind, pupilIds: [one, other] }) => ({
          kind: KINDS[kind],
          studentIds: [students.nameOf(one), students.nameOf(other)],
        })),
      gatherings: setting.rules.flatMap(({ subjectId, maxClasses }) =>
        maxClasses ? [{ optionId: subjects.nameOf(subjectId), maxClasses }] : []
      ),
      maxElectives: setting.maxElectives,
      priorities: setting.priorities.map((one) => CRITERIA[one]),
    }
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
