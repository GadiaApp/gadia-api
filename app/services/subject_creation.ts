import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Subject from '#models/subject'
import { COLOURS, SHORT_NAME_LENGTH } from '#validators/structure'

interface NewSubject {
  name: string
  shortName?: string
  colour?: number
  code?: string | null
  isActive?: boolean
  isElective?: boolean
  isGeneric?: boolean
}

const SHORTER: [RegExp, string][] = [
  [/^spécialité(?= )/i, 'Spé'],
  [/(llcer? )?anglais,? monde contemporain/i, 'AMC'],
]

/**
 * Keeps what tells the specialities apart: cut as they are, two of them would look the same.
 */
export function shorten(name: string) {
  const short = SHORTER.reduce((text, [long, word]) => text.replace(long, word), name)
  return Array.from(short).slice(0, SHORT_NAME_LENGTH).join('').trim()
}

/**
 * Picks the first of the colours that the fewest subjects have. Those that are not taught do not
 * count: they are rarely next to the others.
 */
async function pickColour(client: TransactionClientContract) {
  const uses = Array.from({ length: COLOURS }, () => 0)
  const taught = await Subject.query({ client }).where('isGeneric', false).select('colour')
  for (const { colour } of taught) uses[colour - 1]++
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
