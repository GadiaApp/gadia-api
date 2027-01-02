import type { AnswerRule, PageReading, ReviewReason } from '#contracts/paper_forms'

type SheetReading = Pick<Extract<PageReading, { status: 'read' }>, 'boxes' | 'isSigned'>

const NUMBERS = ['ZÉRO', 'UNE', 'DEUX', 'TROIS', 'QUATRE', 'CINQ', 'SIX', 'SEPT', 'HUIT', 'NEUF']

const countBoxes = (count: number) => `${NUMBERS[count] ?? count} case${count > 1 ? 's' : ''}`

/**
 * What the sheet asks, as it is printed.
 */
export function describeRule(rule: AnswerRule): string {
  if (rule.kind === 'any') return 'Noircissez autant de cases que vous voulez.'
  if (rule.kind === 'exactly' && rule.aloneNames?.length)
    return `Noircissez ${countBoxes(rule.count)}, ou UNE seule série technologique.`
  return `Noircissez ${rule.kind === 'at_most' ? 'au plus ' : ''}${countBoxes(rule.count)}.`
}

/**
 * Whether these boxes are an answer to the question
 */
export function fits(chosen: string[], rule: AnswerRule): boolean {
  if (rule.kind === 'any') return true
  if (rule.kind === 'at_most') return chosen.length <= rule.count
  const hasAlone = chosen.some((name) => rule.aloneNames?.includes(name))
  return chosen.length === (hasAlone ? 1 : rule.count)
}

/**
 * Why a person has to look at this sheet. Without any reason, its answers can be kept.
 */
export function reviewReasons({ boxes, isSigned }: SheetReading, rule: AnswerRule): ReviewReason[] {
  const chosen = boxes.filter(({ state }) => state === 'chosen').map(({ name }) => name)
  const reasons: [ReviewReason, boolean][] = [
    ['doubt', boxes.some(({ state }) => state === 'doubtful')],
    ['count', !fits(chosen, rule)],
    ['signature', isSigned === false],
  ]
  return reasons.filter(([, applies]) => applies).map(([reason]) => reason)
}
