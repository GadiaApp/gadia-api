import type { AnswerRule, PageReading, ReviewReason } from '#contracts/paper_forms'

type SheetReading = Pick<Extract<PageReading, { status: 'read' }>, 'boxes' | 'isSigned'>

const NUMBERS = ['ZÉRO', 'UNE', 'DEUX', 'TROIS', 'QUATRE', 'CINQ', 'SIX', 'SEPT', 'HUIT', 'NEUF']

const countBoxes = (count: number) => `${NUMBERS[count] ?? count} case${count > 1 ? 's' : ''}`

/**
 * What the sheet asks, as it is printed.
 */
export function describeRule(rule: AnswerRule): string {
  if (rule.kind === 'any') return 'Noircissez autant de cases que vous voulez.'
  return `Noircissez ${rule.kind === 'at_most' ? 'au plus ' : ''}${countBoxes(rule.count)}.`
}

function fits(count: number, rule: AnswerRule): boolean {
  if (rule.kind === 'any') return true
  return rule.kind === 'exactly' ? count === rule.count : count <= rule.count
}

/**
 * Why a person has to look at this sheet. Without any reason, its answers can be kept.
 */
export function reviewReasons({ boxes, isSigned }: SheetReading, rule: AnswerRule): ReviewReason[] {
  const count = boxes.filter(({ state }) => state === 'chosen').length
  const reasons: [ReviewReason, boolean][] = [
    ['doubt', boxes.some(({ state }) => state === 'doubtful')],
    ['count', !fits(count, rule)],
    ['signature', isSigned === false],
  ]
  return reasons.filter(([, applies]) => applies).map(([reason]) => reason)
}
