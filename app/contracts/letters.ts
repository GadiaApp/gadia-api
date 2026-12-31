/**
 * What a letter is about. It decides what the template can say.
 */
export const LETTER_KINDS = ['absences', 'threshold', 'summons', 'measure'] as const
export type LetterKind = (typeof LETTER_KINDS)[number]

const COMMON = ['élève', 'classe', 'établissement'] as const

/**
 * What the text of a template can name between braces. Those who write it read these words: they
 * are in French.
 */
export const LETTER_VARIABLES = {
  absences: [...COMMON, 'absences'],
  threshold: [...COMMON, 'demi-journées', 'mois'],
  summons: [...COMMON, 'jour', 'heure', 'lieu'],
  measure: [...COMMON, 'mesure', 'motif', 'précisions'],
} as const satisfies Record<LetterKind, readonly string[]>

export type LetterVariable = (typeof LETTER_VARIABLES)[LetterKind][number]

/**
 * A paragraph, or the list of the absences
 */
export type LetterBlock = { text: string } | { items: string[] }

/**
 * A letter as it was made: what changes later in the school does not change it
 */
export interface LetterContent {
  school: string
  letterhead: string[]
  date: string
  recipients: { id: string; name: string }[]

  /**
   * Empty when it is missing, or when the person hides it: nothing else in the letter says so
   */
  address: string[]
  subject: string
  blocks: LetterBlock[]
}
