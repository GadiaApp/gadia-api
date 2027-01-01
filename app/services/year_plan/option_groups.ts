import type { PlannedPupil } from '#contracts/class_plan'

export interface OptionGroup {
  subjectId: string
  classIds: string[]
  pupilIds: string[]

  /**
   * The whole class follows the option: it needs no group of its own
   */
  isWholeClass: boolean
}

/**
 * Makes the groups of the options once the classes are known. The pupils of a class stay together,
 * and the classes that have the same option share a group as long as it is not too large.
 */
export function gatherOptions(pupils: PlannedPupil[], maxSize: number): OptionGroup[] {
  const placed = pupils.filter(({ classId }) => classId !== null)
  const classes = Map.groupBy(placed, ({ classId }) => classId!)
  const subjectIds = [...new Set(placed.flatMap(({ optionIds }) => optionIds))].toSorted()
  return subjectIds.flatMap((subjectId) => {
    const parts = [...classes]
      .map(([classId, members]) => ({
        classId,
        size: members.length,
        pupilIds: members.filter((one) => one.optionIds.includes(subjectId)).map(({ id }) => id),
      }))
      .filter(({ pupilIds }) => pupilIds.length > 0)
      .toSorted((a, b) => b.pupilIds.length - a.pupilIds.length)
    const groups: OptionGroup[] = []
    for (const { classId, size, pupilIds } of parts) {
      const isWholeClass = pupilIds.length === size
      const open = groups.find(
        (one) => !one.isWholeClass && one.pupilIds.length + pupilIds.length <= maxSize
      )
      if (isWholeClass || !open)
        groups.push({ subjectId, classIds: [classId], pupilIds, isWholeClass })
      else {
        open.classIds.push(classId)
        open.pupilIds.push(...pupilIds)
      }
    }
    return groups
  })
}
