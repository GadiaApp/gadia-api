interface Named {
  id: string
  firstName: string
  lastName: string
  usageName: string | null
}

/**
 * Name of a person as the school uses it.
 */
export function describeName({ id, firstName, lastName, usageName }: Named) {
  return { id, firstName, lastName: usageName || lastName }
}

const french = new Intl.Collator('fr', { numeric: true })

/**
 * Sorts by last name then first name, accents included as in a French list.
 */
export function byName(
  a: { firstName: string; lastName: string },
  b: { firstName: string; lastName: string }
) {
  return french.compare(a.lastName, b.lastName) || french.compare(a.firstName, b.firstName)
}

export const byLabel = (a: { name: string }, b: { name: string }) => french.compare(a.name, b.name)
