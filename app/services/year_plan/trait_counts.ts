import { CLASS_TRAITS, type ClassTrait, type TraitCount } from '#contracts/class_plan'

/**
 * What each pupil has for a trait: nothing, one value, or several
 */
export type TraitValues = Map<string, string[]>

const mostCommon = (values: string[]) => {
  const sizes = [...Map.groupBy(values, (value) => value)]
  return sizes.toSorted(([, one], [, other]) => other.length - one.length)[0]?.[0]
}

/**
 * Counts what each class has of the traits that matter
 */
export function countTraits(
  traits: Record<ClassTrait, TraitValues>,
  active: readonly string[],
  classIds: string[],
  pupils: { id: string; classId: string | null }[]
): TraitCount[] {
  return CLASS_TRAITS.filter((code) => active.includes(code)).flatMap((code) => {
    const valuesOf = ({ id }: { id: string }) => traits[code].get(id) ?? []
    const usual = code === 'ages' ? mostCommon(pupils.flatMap(valuesOf)) : undefined
    return classIds.map((classId) => {
      const values = pupils.filter((one) => one.classId === classId).map(valuesOf)
      const count =
        code === 'formerClasses'
          ? new Set(values.flat()).size
          : values.filter((own) => own.some((value) => value !== usual)).length
      return { code, classId, count }
    })
  })
}
