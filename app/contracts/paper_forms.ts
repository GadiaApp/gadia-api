/**
 * A part of a printed sheet that the reader looks for, in millimetres from its top left corner
 */
export interface SheetZone {
  /**
   * - marker: one of the four corner marks. The one at the bottom right is hollow.
   * - code: a QR code with the number of the sheet
   * - option: a box to blacken, named after its answer
   * - signature: the frame for a guardian
   */
  kind: 'marker' | 'code' | 'option' | 'signature'
  name: string
  x: number
  y: number
  width: number
  height: number
}

/**
 * How many boxes a question asks for
 */
export type AnswerRule = { kind: 'exactly' | 'at_most'; count: number } | { kind: 'any' }

/**
 * A box is doubtful when a person has to look at it: the reader never guesses
 */
export type BoxState = 'chosen' | 'empty' | 'doubtful'

export interface ReadBox {
  name: string
  state: BoxState
}

/**
 * Why nothing can be read on a page:
 * - code: no number that can be read
 * - several: the codes of two sheets on one page
 * - marks: fewer than three corner marks
 * - distorted: the page does not have the shape of its sheet
 * - size: far too small or too large for a sheet
 */
export type UnreadableReason = 'code' | 'several' | 'marks' | 'distorted' | 'size'

/**
 * What a page of a scan holds. It says nothing of anybody: the number only means something in the
 * database.
 */
export type PageReading =
  | { page: number; status: 'blank' }
  | { page: number; status: 'unreadable'; reason: UnreadableReason; number: string | null }
  | { page: number; status: 'unknown'; number: string }
  | { page: number; status: 'read'; number: string; boxes: ReadBox[]; isSigned: boolean | null }

/**
 * Why a whole file is refused:
 * - broken: not a PDF, or a damaged one
 * - locked: it asks for a password
 * - too_many_pages
 * - too_coarse: fewer than 200 dots per inch
 * - too_heavy: too large a file, or one that took too much time or memory
 */
export type ScanProblem = 'broken' | 'locked' | 'too_many_pages' | 'too_coarse' | 'too_heavy'
