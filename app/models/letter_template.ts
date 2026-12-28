import { LetterTemplateSchema } from '#database/schema'
import type { LetterKind } from '#contracts/letters'

/**
 * Text that the school sends on paper, with variables between braces
 */
export default class LetterTemplate extends LetterTemplateSchema {
  declare kind: LetterKind
}
