export interface Addressee {
  id: string
  name: string
  postalAddress: string | null
  isContactConfidential: boolean
}

export interface Household {
  recipients: { id: string; name: string }[]
  address: string[]

  /**
   * Why no address is written: nobody knows it, or it must stay hidden
   */
  missing: 'unknown' | 'hidden' | null
}

const linesOf = (address: string | null) =>
  (address ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

/**
 * The same address written with other capitals, spaces or commas stays the same one
 */
const sameAs = (address: string[]) =>
  address
    .join(' ')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z\d]+/g, ' ')
    .trim()

/**
 * Tells who gets the letters of a pupil: one for the people who live at the same place. Somebody
 * who hides their address always has a letter of their own, and it is written nowhere: not even on
 * the letter of a relative who would have the same one.
 */
export function groupHouseholds(addressees: Addressee[]): Household[] {
  const hidden = new Set(
    addressees
      .filter(({ isContactConfidential }) => isContactConfidential)
      .map(({ postalAddress }) => sameAs(linesOf(postalAddress)))
      .filter(Boolean)
  )
  const households = new Map<string, Household>()
  for (const { id, name, postalAddress, isContactConfidential } of addressees) {
    const lines = linesOf(postalAddress)
    const place = sameAs(lines)
    const isHidden = isContactConfidential || hidden.has(place)
    const isAlone = isHidden || place === ''
    const known = isAlone ? undefined : households.get(place)
    if (known) {
      known.recipients.push({ id, name })
      continue
    }
    households.set(isAlone ? id : place, {
      recipients: [{ id, name }],
      address: isAlone ? [] : lines,
      missing: isHidden ? 'hidden' : isAlone ? 'unknown' : null,
    })
  }
  return [...households.values()]
}
