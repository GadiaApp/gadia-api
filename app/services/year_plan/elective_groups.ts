import { randomUUID } from 'node:crypto'
import type { SolverElectives, SolverElectivesRequest } from '#contracts/solver'
import { InvalidGrid } from '#exceptions/solver_exceptions'

export interface ElectiveContent {
  /**
   * "block" is counted from 0
   */
  groups: { subjectId: string; block: number }[]

  /**
   * Ranks of the groups of each pupil. None for a pupil without a place.
   */
  pupils: { id: string; subjectIds: string[]; groups: number[] }[]
}

export interface ChosenSubjects {
  id: string
  subjectIds: string[]

  /**
   * Pupils with the same mark are kept together as much as possible
   */
  classId: string
}

interface Offer {
  subjectId: string
  minSize: number
  maxSize: number
  maxTogether: number
}

type Question = Pick<SolverElectivesRequest, 'blocks' | 'subjects' | 'choices'>

const keyOf = (subjectIds: string[]) => subjectIds.toSorted().join(' ')

/**
 * Says the choices of a level in the words of the solver, then reads its answer. Every name is
 * drawn for this question only, and the pupils are only counted.
 */
export default class ElectiveQuestion {
  private readonly subjectNames: Map<string, string>
  private readonly choices: { name: string; pupils: ChosenSubjects[] }[]

  constructor(
    pupils: ChosenSubjects[],
    private blocks: number,
    private offers: Offer[]
  ) {
    this.subjectNames = new Map(offers.map(({ subjectId }) => [subjectId, randomUUID()]))
    const sorted = pupils.toSorted((a, b) => a.classId.localeCompare(b.classId))
    const choices = Map.groupBy(sorted, ({ subjectIds }) => keyOf(subjectIds))
    this.choices = [...choices.values()].map((same) => ({ name: randomUUID(), pupils: same }))
  }

  ask(): Question {
    return {
      blocks: this.blocks,
      subjects: this.offers.map(({ subjectId, minSize, maxSize, maxTogether }) => ({
        ...{ id: this.subjectNames.get(subjectId)!, minSize, maxSize, maxTogether },
      })),
      choices: this.choices.map(({ name, pupils }) => ({
        id: name,
        size: pupils.length,
        subjectIds: pupils[0].subjectIds.map((id) => this.subjectNames.get(id)!),
      })),
    }
  }

  /**
   * Gives the places to the pupils. An answer that does not fit what was asked is refused.
   */
  read({ groups, shares }: SolverElectives): ElectiveContent {
    const subjects = new Map([...this.subjectNames].map(([id, name]) => [name, id]))
    const known = groups.map(({ subjectId, block }) => {
      const id = subjects.get(subjectId)
      if (!id || block >= this.blocks) throw new InvalidGrid()
      return { subjectId: id, block }
    })
    const left = new Map(this.choices.map(({ name, pupils }) => [name, [...pupils]]))
    const placed = shares.flatMap(({ choiceId, size, groups: ranks }) => {
      const pupils = left.get(choiceId)?.splice(0, size) ?? []
      if (pupils.length < size) throw new InvalidGrid()
      return pupils.map(({ id, subjectIds }) => ({ id, subjectIds, groups: ranks }))
    })
    const waiting = [...left.values()].flat()
    const pupils = [
      ...placed,
      ...waiting.map(({ id, subjectIds }) => ({ id, subjectIds, groups: [] })),
    ]
    if (placed.some((pupil) => !isSound(known, pupil))) throw new InvalidGrid()
    return { groups: known, pupils }
  }
}

/**
 * Whether the groups of a pupil are the subjects that they chose, at different times
 */
export function isSound(
  groups: ElectiveContent['groups'],
  { subjectIds, groups: ranks }: Pick<ElectiveContent['pupils'][number], 'subjectIds' | 'groups'>
) {
  const attended = ranks.flatMap((rank) => groups[rank] ?? [])
  const blocks = new Set(attended.map(({ block }) => block))
  return (
    blocks.size === ranks.length &&
    keyOf(attended.map(({ subjectId }) => subjectId)) === keyOf(subjectIds)
  )
}

/**
 * Tells two lists of choices apart, whatever their order
 */
export const markOf = (pupils: Pick<ChosenSubjects, 'id' | 'subjectIds'>[]) =>
  pupils
    .map(({ id, subjectIds }) => `${id} ${keyOf(subjectIds)}`)
    .toSorted()
    .join()

/**
 * The short name of each subject, or the whole one when several subjects share the short name: a
 * long name that is cut can look like another one.
 */
export function nameSubjects(subjects: { id: string; name: string; shortName: string }[]) {
  const counts = Map.groupBy(subjects, ({ shortName }) => shortName.toLowerCase())
  return new Map(
    subjects.map(({ id, name, shortName }) => [
      id,
      counts.get(shortName.toLowerCase())!.length > 1 ? name : shortName,
    ])
  )
}

/**
 * Names such as "Première Maths 1A": the number is the block, and the letter tells apart the
 * groups of the same name in it. Two groups never have the same one.
 */
export function nameGroups(
  groups: ElectiveContent['groups'],
  level: string,
  subjects: Map<string, string>
) {
  const counts = new Map<string, number>()
  return groups.map(({ subjectId, block }) => {
    const start = `${level} ${subjects.get(subjectId)}`.slice(0, MOST_LETTERS - LONGEST_END)
    const key = `${start.toLowerCase()} ${block}`
    const rank = counts.get(key) ?? 0
    counts.set(key, rank + 1)
    return `${start} ${block + 1}${letterOf(rank)}`
  })
}

export const MOST_LETTERS = 50

/**
 * As in " 6AB"
 */
const LONGEST_END = 4

const letterOf = (rank: number): string =>
  (rank >= 26 ? letterOf(Math.floor(rank / 26) - 1) : '') + String.fromCharCode(65 + (rank % 26))
