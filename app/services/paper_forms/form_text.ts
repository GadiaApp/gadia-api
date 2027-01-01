import type { AnswerRule } from '#contracts/paper_forms'
import { writeDay } from '#services/letters/dates'
import { linesOf } from '#services/letters/letterhead'
import SchoolSettings from '#models/school_settings'
import type { PrintedForm } from '#services/paper_forms/print_sheets'

export interface FormText {
  title: string
  question: string
  isSigned: boolean

  /**
   * Written after "À rendre", for example "au professeur principal"
   */
  giveBackTo: string | null
  giveBackOn: string | null
}

function writeGiveBack({ giveBackTo, giveBackOn }: FormText): string | null {
  if (!giveBackTo && !giveBackOn) return null
  const to = giveBackTo ? ` ${giveBackTo}` : ''
  const before = giveBackOn ? ` avant le ${writeDay(giveBackOn)}` : ''
  return `À rendre${to}${before}.`
}

/**
 * What the sheets of a form say to everybody, with the name of the school as it is today
 */
export async function composeForm(text: FormText, count: number): Promise<PrintedForm> {
  const settings = await SchoolSettings.first()
  const rule: AnswerRule = { kind: 'exactly', count }
  return {
    ...{ title: text.title, question: text.question, isSigned: text.isSigned, rule },
    school: settings?.name ?? '',
    letterhead: linesOf(settings?.letterhead ?? null),
    giveBack: writeGiveBack(text),
  }
}
