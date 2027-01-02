import { plain, readNationalNumber } from '#services/import/values'

export const PHOTO_RULES = ['name', 'number'] as const
export type PhotoRule = (typeof PHOTO_RULES)[number]

/**
 * Why a file goes to nobody:
 * - unknown: nobody has this name or this number
 * - several: several people have this name
 * - repeated: several files are for the same person
 * - refused: the family does not want a photo
 */
export type PhotoDoubt = 'unknown' | 'several' | 'repeated' | 'refused'

interface Candidate {
  id: string
  firstName: string
  lastName: string
  usageName: string | null
  nationalNumber: string | null
  isPhotoAllowed: boolean
}

interface NameMatch {
  personId: string | null
  doubt: PhotoDoubt | null
}

const withoutEnd = (name: string) => name.replace(/\.[^.]*$/, '')

/**
 * What the file of a person is called: the last name then the first name, whatever is between
 * them, or the national number
 */
function keysOf(person: Candidate, rule: PhotoRule) {
  if (rule === 'number') return person.nationalNumber ? [person.nationalNumber] : []
  const lastNames = [person.lastName, person.usageName ?? person.lastName]
  return [...new Set(lastNames.map((lastName) => plain(`${lastName} ${person.firstName}`)))]
}

const keyOf = (name: string, rule: PhotoRule) =>
  rule === 'number' ? readNationalNumber(withoutEnd(name)) : plain(withoutEnd(name))

/**
 * Finds whose photo each file is, from its name. In doubt, it goes to nobody.
 */
export function matchNames(names: string[], rule: PhotoRule, people: Candidate[]): NameMatch[] {
  const known = Map.groupBy(
    people.flatMap((person) => keysOf(person, rule).map((key) => ({ key, person }))),
    ({ key }) => key
  )
  const found = names.map((name) => {
    const key = keyOf(name, rule)
    return (key && known.get(key)?.map(({ person }) => person)) || []
  })
  const alone = found.flatMap((all) => (all.length === 1 ? [all[0].id] : []))
  const uses = Map.groupBy(alone, (id) => id)
  const doubtOf = (all: Candidate[]): PhotoDoubt | null => {
    if (all.length === 0) return 'unknown'
    if (all.length > 1) return 'several'
    if (!all[0].isPhotoAllowed) return 'refused'
    return uses.get(all[0].id)!.length > 1 ? 'repeated' : null
  }
  return found.map((all) => {
    const doubt = doubtOf(all)
    return { personId: doubt ? null : all[0].id, doubt }
  })
}
