import {
  LETTER_VARIABLES,
  type LetterBlock,
  type LetterKind,
  type LetterVariable,
} from '#contracts/letters'

/**
 * What each variable says. The absences are a list: alone in a paragraph, they have one line each.
 */
export type LetterValues = Partial<Record<LetterVariable, string | string[]>>

const VARIABLE = /\{([^{}]*)\}/g

/**
 * Lists what a text names between braces and that a letter of this kind cannot say
 */
export function findUnknownVariables(text: string, kind: LetterKind): string[] {
  const known: readonly string[] = LETTER_VARIABLES[kind]
  return [...text.normalize('NFC').matchAll(VARIABLE)]
    .map(([, name]) => name)
    .filter((name) => !known.includes(name))
}

/**
 * Replaces the variables once: a name that holds braces is shown as it is
 */
export function fillLine(text: string, values: LetterValues): string {
  return text.normalize('NFC').replace(VARIABLE, (whole, name: LetterVariable) => {
    const value = values[name]
    if (value === undefined) return whole
    return Array.isArray(value) ? value.join(' ; ') : value
  })
}

/**
 * Cuts a text at its empty lines, then fills each paragraph
 */
export function fillBody(body: string, values: LetterValues): LetterBlock[] {
  return body
    .replaceAll('\r\n', '\n')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => {
      const alone = /^\{([^{}]*)\}$/.exec(paragraph.normalize('NFC'))?.[1] as LetterVariable
      const value = values[alone]
      return Array.isArray(value) ? { items: value } : { text: fillLine(paragraph, values) }
    })
}
