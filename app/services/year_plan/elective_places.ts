import type { ElectiveContent } from '#services/year_plan/elective_groups'

type Group = ElectiveContent['groups'][number]
type Pupil = ElectiveContent['pupils'][number]

/**
 * Why a pupil has no place:
 *
 * - no_group: nobody opened a group of these subjects
 * - same_block: these two subjects only exist in the same block
 * - full: the groups that could suit are full
 * - clash: the subjects cannot all take place at different times
 */
export interface NoPlace {
  code: 'no_group' | 'same_block' | 'full' | 'clash'
  subjects: { subjectId: string; block: number | null }[]
}

const MOST_CHOICES = 6
const MOST_NAMED = 2

/**
 * Looks for the places of pupils in some groups. A pupil never has two groups in a block, and a
 * group never goes beyond its largest size.
 */
export default class ElectivePlaces {
  private readonly loads: number[]

  constructor(
    private groups: Group[],
    pupils: Pupil[],
    private blocks: number,
    private maxSizes: Map<string, number>
  ) {
    this.loads = groups.map(() => 0)
    for (const pupil of pupils) for (const rank of pupil.groups) this.loads[rank]++
  }

  isFull(rank: number) {
    const most = this.maxSizes.get(this.groups[rank].subjectId)
    return most !== undefined && this.loads[rank] >= most
  }

  /**
   * Groups that a pupil could have, with the fewest changes first, then the emptiest groups
   */
  list(pupil: Pupil): number[][] {
    const found: number[][] = []
    this.search(pupil, [], new Set(), (choice) => {
      found.push(choice)
      return false
    })
    const changes = (choice: number[]) =>
      choice.filter((rank) => !pupil.groups.includes(rank)).length
    const fullest = (choice: number[]) => Math.max(...choice.map((rank) => this.loads[rank]))
    return found
      .filter((choice) => changes(choice) > 0)
      .toSorted((a, b) => changes(a) - changes(b) || fullest(a) - fullest(b))
      .slice(0, MOST_CHOICES)
  }

  hasPlace(pupil: Pupil) {
    let isFound = false
    this.search(pupil, [], new Set(), () => (isFound = true))
    return isFound
  }

  explain({ subjectIds, groups }: Pupil): NoPlace {
    const open = subjectIds.map((subjectId) => ({ subjectId, blocks: this.blocksOf(subjectId) }))
    const absent = open.filter(({ blocks }) => blocks.length === 0)
    if (absent.length > 0)
      return {
        code: 'no_group',
        subjects: absent.map(({ subjectId }) => ({ subjectId, block: null })),
      }

    const alone = open.filter(({ blocks }) => blocks.length === 1)
    for (const [index, one] of alone.entries()) {
      const other = alone.slice(index + 1).find(({ blocks }) => blocks[0] === one.blocks[0])
      if (other)
        return {
          code: 'same_block',
          subjects: [one, other].map(({ subjectId, blocks }) => ({ subjectId, block: blocks[0] })),
        }
    }

    const pupil = { id: '', subjectIds, groups }
    const full = open.flatMap(({ subjectId, blocks }) =>
      blocks
        .filter((block) => !this.hasRoom(pupil, subjectId, block))
        .map((block) => ({ subjectId, block }))
    )
    const useful = full.filter(({ subjectId, block }) => this.wouldHelp(pupil, subjectId, block))
    const named = (useful.length > 0 ? useful : full).slice(0, MOST_NAMED)
    return { code: named.length > 0 ? 'full' : 'clash', subjects: named }
  }

  /**
   * A group to open that gives a place to the pupil, or null when one is not enough
   */
  suggest(pupil: Pupil) {
    for (const subjectId of pupil.subjectIds)
      for (let block = 0; block < this.blocks; block++)
        if (this.wouldHelp(pupil, subjectId, block)) return { subjectId, block }
    return null
  }

  private blocksOf(subjectId: string) {
    const blocks = this.groups.filter((one) => one.subjectId === subjectId).map((one) => one.block)
    return [...new Set(blocks)].toSorted()
  }

  private hasRoom(pupil: Pupil, subjectId: string, block: number) {
    return this.groups.some(
      (one, rank) => one.subjectId === subjectId && one.block === block && this.isFree(rank, pupil)
    )
  }

  private isFree(rank: number, pupil: Pupil) {
    return pupil.groups.includes(rank) || !this.isFull(rank)
  }

  /**
   * Whether the other subjects have a place once this one has a group in this block
   */
  private wouldHelp(pupil: Pupil, subjectId: string, block: number) {
    const others = { ...pupil, subjectIds: pupil.subjectIds.filter((id) => id !== subjectId) }
    let isFound = false
    this.search(others, [], new Set([block]), () => (isFound = true))
    return isFound
  }

  /**
   * Goes through every way to give a group to each subject, until "visit" says to stop
   */
  private search(
    pupil: Pupil,
    chosen: number[],
    taken: Set<number>,
    visit: (choice: number[]) => boolean
  ): boolean {
    if (chosen.length === pupil.subjectIds.length) return visit(chosen)
    const subjectId = pupil.subjectIds[chosen.length]
    return this.groups.some((group, rank) => {
      const isPossible =
        group.subjectId === subjectId && !taken.has(group.block) && this.isFree(rank, pupil)
      if (!isPossible) return false
      return this.search(pupil, [...chosen, rank], new Set([...taken, group.block]), visit)
    })
  }
}
