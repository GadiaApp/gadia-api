import { isDeepStrictEqual } from 'node:util'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { ReadBox, ReviewReason } from '#contracts/paper_forms'
import type { Grant } from '#contracts/rights'
import {
  AnswerRefused,
  FormBusy,
  FormClosed,
  NothingToPrint,
  SheetNotFound,
} from '#exceptions/form_exceptions'
import { PersonOutOfReach } from '#exceptions/management_exceptions'
import { ChangedMeanwhile, StructureNotFound } from '#exceptions/structure_exceptions'
import Form from '#models/form'
import FormOption from '#models/form_option'
import FormPage from '#models/form_page'
import FormScan from '#models/form_scan'
import FormSheet from '#models/form_sheet'
import { checkAuthor, ownsScan } from '#services/paper_forms/forms'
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
 * Gives to a sheet what was read on a page. Only two pages change nothing: the same as before, and a
 * clear one that says what is already settled. Any other one waits for a person, doubts and missing
 * signature included. A sheet that only lacked its signature is settled by the same one, signed.
 */
export async function takePage(
  { choiceCount }: Form,
  sheet: FormSheet,
  page: TakenPage,
  trx: TransactionClientContract
) {
  const answer = chosenOf(page.boxes)
  const { boxes, isSigned } = page
  const reasons = reviewReasons({ boxes, isSigned }, { kind: 'exactly', count: choiceCount! })
  const isClear = reasons.length === 0
  const before = sheet.pageId ? await FormPage.find(sheet.pageId, { client: trx }) : null
  const hasSameBoxes = isDeepStrictEqual(before?.boxes, boxes)
  const isFirst = !before && !sheet.answer
  const isSignedNow = isClear && hasSameBoxes && isDeepStrictEqual(sheet.review, ['signature'])
  const version = sheet.version + 1
  if (isFirst || isSignedNow) {
    const settled = { answer: isClear ? answer : null, review: isClear ? null : reasons }
    await sheet.merge({ ...settled, pageId: page.id, version }).save()
    return
  }
  const isSamePage = hasSameBoxes && before?.isSigned === isSigned
  const saysTheSame = isClear && !sheet.review && isDeepStrictEqual(sheet.answer, answer)
  if (isSamePage || saysTheSame) {
    if (!sheet.pageId) await sheet.merge({ pageId: page.id }).save()
    return
  }
  const review = new Set<ReviewReason>([...(sheet.review ?? []), 'versions'])
  await sheet.merge({ review: [...review], pageId: sheet.pageId ?? page.id, version }).save()
}

/**
 * Gives to a sheet a page whose boxes could not be read: somebody types its answer from the picture.
 */
export async function takePicture(sheet: FormSheet, pageId: string) {
  const isFirst = !sheet.pageId && !sheet.answer
  const review = new Set<ReviewReason>([...(sheet.review ?? []), isFirst ? 'attached' : 'versions'])
  const version = sheet.version + 1
  await sheet.merge({ review: [...review], pageId: sheet.pageId ?? pageId, version }).save()
}

/**
 * Locks a sheet whose pupil somebody follows, and who is not of their own family. Any other attempt is
 * logged with this pupil.
 */
async function lockSheet(id: string, rights: Rights, trx: TransactionClientContract) {
  const known = await FormSheet.find(id, { client: trx })
  if (!known) throw new StructureNotFound()
  const grant = await rights.explain('form.manage', known.pupilId, trx)
  if (!grant) throw new PersonOutOfReach(known.pupilId)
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
  if (!page || !ownsScan(page.scan, rights)) throw new SheetNotFound()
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
  await locked.merge({ sheetId: sheet.id, isLinkedByHand: true }).save()
  await takePicture(sheet, locked.id)
  await log({ kind: 'pupil', id: sheet.pupilId }, [grant])
  return { sheetId: sheet.id }
}

/**
 * Undoes the link of a page that a person gave to the wrong sheet. What was decided from it goes away.
 */
export async function detachPage(
  id: string,
  rights: Rights,
  trx: TransactionClientContract,
  log: Log
) {
  const page = await FormPage.find(id, { client: trx })
  if (!page?.sheetId || !page.isLinkedByHand) throw new StructureNotFound()
  const { sheet, grant } = await lockSheet(page.sheetId, rights, trx)
  const locked = await lockRow(FormPage, id, trx)
  if (locked.sheetId !== sheet.id) throw new ChangedMeanwhile()
  await locked.merge({ sheetId: null, isLinkedByHand: false }).save()
  const other = await FormPage.query({ client: trx })
    .where('sheetId', sheet.id)
    .orderBy('createdAt')
    .first()
  await sheet
    .merge({
      ...{ answer: null, decidedBy: null, decidedAt: null, version: sheet.version + 1 },
      ...{ pageId: other?.id ?? null, review: other ? ['versions'] : null },
    })
    .save()
  await log({ kind: 'pupil', id: sheet.pupilId }, [grant])
}

/**
 * Stops to receive sheets. Nothing can be decided any more, so nothing may still wait.
 */
export async function closeForm(id: string, rights: Rights, trx: TransactionClientContract) {
  const form = await lockRow(Form, id, trx)
  checkAuthor(form, rights)
  if (!form.printedAt) throw new NothingToPrint()
  const reading = await FormScan.query({ client: trx }).where({ formId: id, state: 'reading' })
  const waiting = await FormSheet.query({ client: trx }).where('formId', id).whereNotNull('review')
  if (reading.length + waiting.length > 0) throw new FormBusy()
  return form.merge({ closedAt: form.closedAt ?? DateTime.now() }).save()
}
