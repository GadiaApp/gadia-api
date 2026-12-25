import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Subject from '#models/subject'
import { COLOURS, SHORT_NAME_LENGTH } from '#validators/structure'

interface NewSubject {
  name: string
  shortName?: string
  colour?: number
  code?: string | null
  isActive?: boolean
}

const shorten = (name: string) => Array.from(name).slice(0, SHORT_NAME_LENGTH).join('').trim()

/**
 * Picks the first of the colours that the fewest subjects have.
 */
async function pickColour(client: TransactionClientContract) {
  const uses = Array.from({ length: COLOURS }, () => 0)
  for (const { colour } of await Subject.query({ client }).select('colour')) uses[colour - 1]++
  return uses.indexOf(Math.min(...uses)) + 1
}

/**
 * Creates a subject. Its short name and its colour are chosen when nobody gives
 * them.
 */
export async function createSubject(
  { name, shortName, colour, ...rest }: NewSubject,
  client: TransactionClientContract
) {
  const values = {
    ...rest,
    name,
    shortName: shortName ?? shorten(name),
    colour: colour ?? (await pickColour(client)),
  }
  return Subject.create(values, { client })
}
