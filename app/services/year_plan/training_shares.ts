interface SharedClass {
  id: string

  /**
   * Empty for a class that takes everybody
   */
  trainingIds: string[]
}

interface SharedPupil {
  trainingId: string | null
}

export interface TrainingShare<Pupil> {
  classIds: string[]
  pupils: Pupil[]
}

/**
 * Whether a class can have a pupil
 */
export const accepts = ({ trainingIds }: SharedClass, { trainingId }: SharedPupil) =>
  trainingIds.length === 0 || trainingId === null || trainingIds.includes(trainingId)

/**
 * Cuts a level in parts that have no class in common, such as the general classes and those of a
 * technological series. Each part is calculated alone. The pupils whom no class takes are left out.
 */
export function shareByTraining<Pupil extends SharedPupil>(
  classes: SharedClass[],
  pupils: Pupil[]
): TrainingShare<Pupil>[] {
  let shares = classes.map(({ id }) => ({ classIds: [id], pupils: [] as Pupil[] }))
  for (const [trainingId, members] of Map.groupBy(pupils, (one) => one.trainingId)) {
    const open = new Set(classes.filter((one) => accepts(one, { trainingId })).map(({ id }) => id))
    const isOpen = ({ classIds }: TrainingShare<Pupil>) => classIds.some((id) => open.has(id))
    const joined = shares.filter(isOpen)
    if (joined.length === 0) continue
    shares = [
      ...shares.filter((share) => !isOpen(share)),
      {
        classIds: joined.flatMap(({ classIds }) => classIds),
        pupils: [...joined.flatMap((share) => share.pupils), ...members],
      },
    ]
  }
  return shares.filter((share) => share.pupils.length > 0)
}
