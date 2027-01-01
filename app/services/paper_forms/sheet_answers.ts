import { isDeepStrictEqual } from 'node:util'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { ReadBox, ReviewReason } from '#contracts/paper_forms'
import type { Grant } from '#contracts/rights'
import {
  AnswerRefused,
  FormClosed,
  NothingToPrint,
  SheetNotFound,
} from '#exceptions/form_exceptions'
import { ChangedMeanwhile, StructureNotFound } from '#exceptions/structure_exceptions'
import Form from '#models/form'
import FormOption from '#models/form_option'
import FormPage from '#models/form_page'
import FormSheet from '#models/form_sheet'
import { checkAuthor } from '#services/paper_forms/forms'
import { reviewReasons } from '#services/paper_forms/rules'
import type { Rights } from '#services/rights_service'
import { lockRow } from '#services/structure_change'
import { lockOwnPupils } from '#services/year_plan/own_pupils'

type Log = (target: Target, grants: Grant[]) => Promise<void>

interface TakenPage {
  id: string
  boxes: ReadBox[]
  isSigned: boolean | null
}

const chosenOf = (boxes: ReadBox[]) =>
  boxes.filter(({ state }) => state === 'chosen').map(({ name }) => name)

/**
 * Gives to a sheet what was read on a page. A page that says the same as before changes nothing. One
 * that says something else waits for a person, and so does one that differs from what was typed. A
 * sheet that only lacked its signature is settled by the same one, signed.
 */
export async function takePage(
  { choiceCount }: Form,
  sheet: FormSheet,
  page: TakenPage,
  trx: TransactionClientContract
) {
  const answer = chosenOf(page.boxes)
  const reading = { boxes: page.boxes, isSigned: page.isSigned }
  const reasons = reviewReasons(reading, { kind: 'exactly', count: choiceCount! })
  const before = sheet.pageId ? await FormPage.find(sheet.pageId, { client: trx }) : null
  const isFirst = !before && !sheet.answer
  const isSame = before?.boxes
    ? isDeepStrictEqual(before.boxes, page.boxes)
    : isDeepStrictEqual(sheet.answer, answer)
  const isSignedNow = isDeepStrictEqual(sheet.review, ['signature']) && isSame && !reasons.length
  if (isFirst || isSignedNow) {
    const isSettled = reasons.length === 0
    await sheet
      .merge({
        ...{ pageId: page.id, version: sheet.version + 1 },
        ...{ answer: isSettled ? answer : null, review: isSettled ? null : reasons },
      })
      .save()
    return
  }
  const isNothingNew = isSame || (!sheet.review && isDeepStrictEqual(sheet.answer, answer))
  if (isNothingNew) return
  const review = new Set<ReviewReason>([...(sheet.review ?? []), 'versions'])
  await sheet.merge({ review: [...review], version: sheet.version + 1 }).save()
}

/**
 * Locks a sheet whose pupil somebody follows, and who is not of their own family. Any other one does
 * not exist for them.
 */
async function lockSheet(id: string, rights: Rights, trx: TransactionClientContract) {
  const known = await FormSheet.find(id, { client: trx })
  const grant = known && (await rights.explain('form.manage', known.pupilId, trx))
  if (!known || !grant) throw new StructureNotFound()
  const form = await lockRow(Form, known.formId, trx)
  await lockOwnPupils([known.pupilId], rights, trx, 'form.manage')
  if (form.closedAt) throw new FormClosed()
  return { form, sheet: await lockRow(FormSheet, id, trx), grant }
}

/**
 * Writes what a person decided, from the picture or for a sheet that never came back. Nothing chosen
 * is an answer too.
 */
export async function decideSheet(
  id: string,
  { version, subjectIds }: { version: number; subjectIds: string[] },
  rights: Rights,
  trx: TransactionClientContract,
  log: Log
) {
  const { form, sheet, grant } = await lockSheet(id, rights, trx)
  if (sheet.version !== version) throw new ChangedMeanwhile()
  const options = await FormOption.query({ client: trx })
    .where('formId', form.id)
    .orderBy('position')
  const answer = options
    .map(({ subjectId }) => subjectId)
    .filter((subjectId) => subjectIds.includes(subjectId))
  const isWhole = subjectIds.length === 0 || subjectIds.length === form.choiceCount
  if (answer.length !== subjectIds.length || !isWhole) throw new AnswerRefused()
  await sheet
    .merge({
      ...{ answer, review: null, version: version + 1 },
      ...{ decidedBy: rights.personId, decidedAt: DateTime.now() },
    })
    .save()
  await log({ kind: 'pupil', id: sheet.pupilId }, [grant])
}

/**
 * Links a page that could not be read to its sheet, by the number that a person read on it. Its answer
 * is still to be typed.
 */
export async function attachPage(
  id: string,
  short: string,
  rights: Rights,
  trx: TransactionClientContract,
  log: Log
) {
  const page = await FormPage.query({ client: trx }).where({ id }).preload('scan').first()
  if (!page) throw new StructureNotFound()
  const found = await FormSheet.query({ client: trx })
    .where('formId', page.scan.formId)
    .whereLike('number', `${short}%`)
  const followed = await rights.explainEach(
    'form.manage',
    found.map(({ pupilId }) => pupilId),
    trx
  )
  const [known, other] = found.filter(({ pupilId }) => followed.has(pupilId))
  if (!known || other) throw new SheetNotFound()
  const { sheet, grant } = await lockSheet(known.id, rights, trx)
  const locked = await lockRow(FormPage, id, trx)
  if (locked.status !== 'unreadable' || locked.sheetId) throw new ChangedMeanwhile()
  await locked.merge({ sheetId: sheet.id }).save()
  const isFirst = !sheet.pageId && !sheet.answer
  const review = new Set<ReviewReason>([...(sheet.review ?? []), isFirst ? 'attached' : 'versions'])
  await sheet
    .merge({
      ...{ review: [...review], version: sheet.version + 1 },
      pageId: sheet.pageId ?? locked.id,
    })
    .save()
  await log({ kind: 'pupil', id: sheet.pupilId }, [grant])
  return { sheetId: sheet.id }
}

/**
 * Stops to receive sheets. Nothing is settled any more.
 */
export async function closeForm(id: string, rights: Rights, trx: TransactionClientContract) {
  const form = await lockRow(Form, id, trx)
  checkAuthor(form, rights)
  if (!form.printedAt) throw new NothingToPrint()
  return form.merge({ closedAt: form.closedAt ?? DateTime.now() }).save()
}
