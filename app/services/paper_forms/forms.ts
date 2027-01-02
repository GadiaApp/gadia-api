import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { DateTime } from 'luxon'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { AnswerRule } from '#contracts/paper_forms'
import type { Grant } from '#contracts/rights'
import {
  FormIncomplete,
  FormPrinted,
  ClassNotFollowed,
  FormClosed,
  NothingToPrint,
  TooManyAnswers,
  YearStarted,
} from '#exceptions/form_exceptions'
import { RightMissing } from '#exceptions/rights_exceptions'
import {
  ChangedMeanwhile,
  ReferenceNotFound,
  StructureNotFound,
} from '#exceptions/structure_exceptions'
import ElectiveSetting from '#models/elective_setting'
import Form, { type FormZones } from '#models/form'
import FormOption from '#models/form_option'
import type FormScan from '#models/form_scan'
import FormSheet from '#models/form_sheet'
import Level from '#models/level'
import PupilChoice from '#models/pupil_choice'
import SchoolYear from '#models/school_year'
import PupilTraining from '#models/pupil_training'
import Subject from '#models/subject'
import Training from '#models/training'
import { bulkInsert } from '#services/bulk_insert'
import FamilyService from '#services/family_service'
import { groupBy } from '#services/group_by'
import { byLabel, byName, describeName } from '#services/names'
import { composeForm, type FormText } from '#services/paper_forms/form_text'
import {
  drawSheet,
  holdsOnPage,
  type PrintedSheet,
  printSheets,
} from '#services/paper_forms/print_sheets'
import { drawSheetNumber, shortNumber } from '#services/paper_forms/sheet_number'
import type { Rights } from '#services/rights_service'
import { lockOpenYear, stateOf } from '#services/school_calendar'
import SchoolIdentity from '#services/school_identity'
import { lockRow } from '#services/structure_change'
import { readPlacements } from '#services/year_placements'

type Log = (target: Target, grants: Grant[]) => Promise<void>

interface Answers {
  count: number
  options: PrintedSheet['options']
}

/**
 * So many electives, or a series alone
 */
export const ruleOf = ({ count, options }: Answers): AnswerRule => ({
  kind: 'exactly',
  count,
  aloneNames: options.filter(({ isSeries }) => isSeries).map(({ id }) => id),
})

const EXAMPLE = { name: 'Camille Exemple', className: '2de A' }

/**
 * Without any limit to some levels
 */
export const followsSchool = (rights: Rights) =>
  rights.of('form.manage').some(({ scope }) => scope.kind === 'school' && scope.levelIds === null)

/**
 * A pile can hold any pupil: only who scanned it, or who follows the whole school, opens the pages
 * that are linked to nobody.
 */
export const ownsScan = ({ authorId }: FormScan, rights: Rights) =>
  followsSchool(rights) || authorId === rights.personId

type Placement = Awaited<ReturnType<typeof readPlacements>>[number]

/**
 * The class that a pupil leaves, or the one where they arrive
 */
const classOf = ({ formerClass, nextClass }: Placement) => formerClass ?? nextClass

/**
 * What the pupils of a level can choose for a year: the electives, from the settings of its groups,
 * then the trainings of the level that have none
 */
async function readOffer(
  schoolYearId: string,
  levelId: string,
  client?: QueryClientContract
): Promise<Answers> {
  const setting = await ElectiveSetting.query({ client })
    .where({ schoolYearId, levelId })
    .preload('offers')
    .first()
  const ids = (setting?.offers ?? []).map(({ subjectId }) => subjectId)
  const subjects = await Subject.query({ client }).whereIn('id', ids)
  const electives = subjects.toSorted(byLabel).map(({ id, name }) => ({ id, label: name }))
  const trainings = await Training.query({ client }).where({ levelId, hasElectives: false })
  const series = trainings
    .toSorted(byLabel)
    .map(({ id, name }) => ({ id, label: name, isSeries: true }))
  return { count: setting?.blocks ?? 0, options: [...electives, ...series] }
}

/**
 * The answers of a form: those of its level until it is printed, and then those on the paper
 */
export async function answersOf(form: Form, client?: QueryClientContract): Promise<Answers> {
  if (form.choiceCount === null) return readOffer(form.schoolYearId, form.levelId, client)
  const rows = await FormOption.query({ client }).where('formId', form.id).orderBy('position')
  return {
    count: form.choiceCount,
    options: rows.map(({ subjectId, trainingId, label }) =>
      trainingId ? { id: trainingId, label, isSeries: true } : { id: subjectId!, label }
    ),
  }
}

function checkAnswers({ count, options }: Answers, isLarge = false) {
  const electives = options.filter(({ isSeries }) => !isSeries)
  if (count === 0 || electives.length < count) throw new FormIncomplete()
  if (!holdsOnPage(options, isLarge)) throw new TooManyAnswers()
}

/**
 * A form as it is read. Its counts only hold the pupils whom the reader follows. A sheet has come back
 * once it has an answer, or something for a person to decide.
 */
async function describe(form: Form, rights: Rights) {
  const sheets = await FormSheet.query()
    .where('formId', form.id)
    .where(rights.pupils('form.manage', 'pupil_id'))
  const waiting = sheets.filter(({ review }) => review)
  const returned = sheets.filter(({ review, answer }) => review ?? answer)
  const { id, version, levelId, title, question, isSigned, giveBackTo, giveBackOn } = form
  return {
    ...{ id, version, levelId, title, question, isSigned, giveBackTo, giveBackOn },
    yearId: form.schoolYearId,
    printedAt: form.printedAt?.toUTC().toISO() ?? null,
    closedAt: form.closedAt?.toUTC().toISO() ?? null,
    sheetCount: sheets.length,
    returnedCount: returned.length,
    reviewCount: waiting.length,
  }
}

export async function readForms(yearId: string, rights: Rights) {
  if (!(await SchoolYear.find(yearId))) throw new StructureNotFound()
  const forms = await Form.query().where('schoolYearId', yearId).orderBy('createdAt').orderBy('id')
  return Promise.all(forms.map((form) => describe(form, rights)))
}

/**
 * Where a sheet stands. Nobody reads the answer of their own family.
 */
function describeSheet(sheet: FormSheet, isOwn: boolean) {
  const { id, version, isLarge, review, answer } = sheet
  const state = review ? 'review' : answer ? 'answered' : 'missing'
  return {
    ...{ id, version, isLarge, isOwnFamily: isOwn },
    short: shortNumber(sheet.number),
    state: state as 'review' | 'answered' | 'missing',
    review: isOwn ? null : review,
    answerIds: isOwn ? null : answer,
    isDecided: sheet.decidedAt !== null,
  }
}

export interface KnownAnswer {
  levelId: string
  subjectIds: string[]
  seriesId: string | null
}

/**
 * What the pupils already chose for the year of a form. It can be for another level: a pupil has one
 * choice for a year. A training without electives is a choice by itself, and "seriesId" says it.
 */
export async function readKnownChoices(
  { schoolYearId }: Form,
  pupilIds: string[],
  client?: QueryClientContract
) {
  const rows = await PupilChoice.query({ client })
    .where({ schoolYearId })
    .whereIn('pupilId', pupilIds)
    .preload('subjects')
  const trained = await PupilTraining.query({ client })
    .where({ schoolYearId })
    .whereIn('pupilId', pupilIds)
    .preload('training')
  const known = new Map<string, KnownAnswer>()
  for (const { pupilId, levelId, subjects } of rows) {
    const subjectIds = subjects.map((subject) => subject.id).toSorted()
    known.set(pupilId, { levelId, subjectIds, seriesId: null })
  }
  for (const { pupilId, training } of trained)
    if (!training.hasElectives)
      known.set(pupilId, { levelId: training.levelId, subjectIds: [], seriesId: training.id })
  return known
}

/**
 * A form with its answers, and the sheets of the pupils whom the reader follows
 */
export async function readForm(id: string, rights: Rights) {
  const form = await Form.find(id)
  if (!form) throw new StructureNotFound()
  const { count, options } = await answersOf(form)
  const given = await listSheets(form, rights)
  const sheetOf = new Map(given.map(({ sheet }) => [sheet.pupilId, sheet]))
  const pupils = await readPlacements(form.schoolYearId, rights, 'form.manage')
  const placed = new Set(pupils.map((pupil) => pupil.id))
  const family = await new FamilyService().relativesOf(rights.personId)
  const isOwn = (pupilId: string) => pupilId === rights.personId || family.has(pupilId)
  const choices = await readKnownChoices(
    form,
    pupils.map((pupil) => pupil.id)
  )
  const others = given
    .filter(({ sheet }) => !placed.has(sheet.pupilId))
    .map(({ sheet }) => ({ ...describeName(sheet.pupil), class: null }))
  const everybody = [
    ...pupils.map((pupil) => ({
      ...{ id: pupil.id, firstName: pupil.firstName, lastName: pupil.lastName },
      class: classOf(pupil),
    })),
    ...others,
  ]
  return {
    ...(await describe(form, rights)),
    ...{ count, options },
    pupils: everybody.toSorted(byName).map((pupil) => {
      const sheet = sheetOf.get(pupil.id)
      return {
        ...pupil,
        choice: isOwn(pupil.id) ? null : (choices.get(pupil.id) ?? null),
        sheet: sheet ? describeSheet(sheet, isOwn(pupil.id)) : null,
      }
    }),
  }
}

async function lockComingYear(id: string, trx: TransactionClientContract) {
  const year = await lockOpenYear(id, trx)
  if (stateOf(year) !== 'upcoming') throw new YearStarted()
  return year
}

export async function addForm(
  yearId: string,
  { levelId, ...text }: FormText & { levelId: string },
  authorId: string,
  trx: TransactionClientContract
) {
  const { id: schoolYearId } = await lockComingYear(yearId, trx)
  if (!(await Level.find(levelId, { client: trx }))) throw new ReferenceNotFound()
  return Form.create({ schoolYearId, levelId, authorId, version: 1, ...text }, { client: trx })
}

/**
 * A form is about a level where its pupils are not yet: who only follows some levels changes their own
 * forms, and who follows the whole school changes all of them.
 */
export function checkAuthor({ authorId }: Form, rights: Rights) {
  if (!followsSchool(rights) && authorId !== rights.personId) throw new RightMissing()
}

async function lockForm(id: string, version: number, trx: TransactionClientContract) {
  const form = await lockRow(Form, id, trx)
  if (form.version !== version) throw new ChangedMeanwhile()
  return form
}

export async function changeForm(
  id: string,
  { version, ...text }: FormText & { version: number },
  rights: Rights,
  trx: TransactionClientContract
) {
  const form = await lockForm(id, version, trx)
  checkAuthor(form, rights)
  if (form.printedAt) throw new FormPrinted()
  return form.merge({ ...text, version: version + 1 }).save()
}

/**
 * Forgets a form that nobody has on paper.
 */
export async function removeForm(id: string, rights: Rights, trx: TransactionClientContract) {
  const form = await lockRow(Form, id, trx)
  checkAuthor(form, rights)
  if (form.printedAt) throw new FormPrinted()
  await form.delete()
  return { id }
}

/**
 * A sheet for nobody, to see what the form gives on paper
 */
const exampleOf = (options: PrintedSheet['options'], isLarge: boolean): PrintedSheet => ({
  ...{ number: drawSheetNumber(), recipient: EXAMPLE, options, isLarge },
})

export async function previewForm(
  yearId: string,
  { levelId, isLarge, ...text }: FormText & { levelId: string; isLarge: boolean }
) {
  const answers = await readOffer(yearId, levelId)
  checkAnswers(answers, isLarge)
  const logo = await new SchoolIdentity().openOwnLogo()
  const form = await composeForm(text, ruleOf(answers))
  return { svg: await drawSheet(form, exampleOf(answers.options, isLarge), logo) }
}

/**
 * Draws one sheet of each size to learn where its boxes are. It is done before any row is locked.
 */
async function measureZones(form: Form, answers: Answers): Promise<FormZones> {
  const { options } = answers
  const hasLarge = holdsOnPage(options, true)
  const sizes = hasLarge ? [false, true] : [false]
  const examples = sizes.map((isLarge) => exampleOf(options, isLarge))
  const { zones } = await printSheets(await composeForm(form, ruleOf(answers)), examples, null)
  return { normal: zones[0], large: zones[1] ?? null }
}

interface SheetsInput {
  version: number
  classIds: string[]
  largePupilIds?: string[]
}

/**
 * Gives a sheet to each pupil of some classes. The first time, the answers and their places are kept:
 * from then on, they are those of the paper. A pupil who already has a sheet keeps it.
 */
export async function makeSheets(
  id: string,
  { version, classIds, largePupilIds = [] }: SheetsInput,
  rights: Rights,
  transaction: <Result>(
    write: (trx: TransactionClientContract) => Promise<Result>
  ) => Promise<Result>,
  log: (trx: TransactionClientContract) => Log
) {
  const known = await Form.find(id)
  if (!known) throw new StructureNotFound()
  const answers = await answersOf(known)
  checkAnswers(answers, largePupilIds.length > 0)
  const zones = known.zones ?? (await measureZones(known, answers))
  const pupils = await readPlacements(known.schoolYearId, rights, 'form.manage')
  const followed = new Set(pupils.map((pupil) => classOf(pupil)?.id))
  const stranger = classIds.find((classId) => !followed.has(classId))
  if (stranger) throw new ClassNotFollowed(stranger)
  const isLarge = new Set(largePupilIds)

  await transaction(async (trx) => {
    await lockComingYear(known.schoolYearId, trx)
    const form = await lockForm(id, version, trx)
    if (form.closedAt) throw new FormClosed()
    if (!isDeepStrictEqual(await answersOf(form, trx), answers)) throw new ChangedMeanwhile()
    if (!form.printedAt) await keepPaper(form, answers, zones, trx)

    const owners = await FormSheet.query({ client: trx }).where('formId', id)
    const served = new Set(owners.map(({ pupilId }) => pupilId))
    const wanted = groupBy(
      pupils.filter((pupil) => !served.has(pupil.id)),
      (pupil) => classOf(pupil)?.id ?? ''
    )
    const rows = classIds.flatMap(wanted).map(({ id: pupilId }) => ({
      ...{ id: randomUUID(), formId: id, pupilId, number: drawSheetNumber() },
      isLarge: isLarge.has(pupilId),
    }))
    if (rows.length === 0) throw new NothingToPrint()
    await bulkInsert(FormSheet, rows, trx)
    await form.merge({ version: version + 1 }).save()
    for (const classId of classIds) {
      const ids = wanted(classId).map((pupil) => pupil.id)
      if (ids.length === 0) continue
      const used = await rights.explainAll('form.manage', ids, trx)
      await log(trx)({ kind: 'group', id: classId }, used)
    }
  })
}

async function keepPaper(
  form: Form,
  { count, options }: Answers,
  zones: FormZones,
  trx: TransactionClientContract
) {
  const rows = options.map(({ id, label, isSeries }, position) => ({
    ...{ formId: form.id, label, position },
    ...(isSeries ? { trainingId: id } : { subjectId: id }),
  }))
  await FormOption.createMany(rows, { client: trx })
  await form.merge({ choiceCount: count, zones, printedAt: DateTime.now() }).save()
}

interface GivenSheet {
  sheet: FormSheet
  group: { id: string; name: string } | null
}

/**
 * The sheets of a form that a person can print, in the order of the classes and of the names. A pupil
 * who has no class for now keeps their sheet.
 */
export async function listSheets(form: Form, rights: Rights): Promise<GivenSheet[]> {
  const sheets = await FormSheet.query()
    .where('formId', form.id)
    .where(rights.pupils('form.manage', 'pupil_id'))
    .preload('pupil')
  const pupils = await readPlacements(form.schoolYearId, rights, 'form.manage')
  const groups = new Map(pupils.map((pupil) => [pupil.id, classOf(pupil)]))
  return sheets
    .map((sheet) => ({ sheet, group: groups.get(sheet.pupilId) ?? null }))
    .toSorted(
      (a, b) =>
        byLabel({ name: a.group?.name ?? '' }, { name: b.group?.name ?? '' }) ||
        byName(describeName(a.sheet.pupil), describeName(b.sheet.pupil))
    )
}

/**
 * Makes the file of some sheets. The same one always has the same number, and its boxes the same
 * places as the first time.
 */
export async function printForm(form: Form, given: GivenSheet[]) {
  if (given.length === 0 || !form.zones) throw new NothingToPrint()
  const answers = await answersOf(form)
  const { options } = answers
  const printed = given.map(({ sheet, group }) => {
    const { firstName, lastName } = describeName(sheet.pupil)
    return {
      ...{ number: sheet.number, isLarge: sheet.isLarge, options },
      recipient: { name: `${firstName} ${lastName}`, className: group?.name ?? 'sans classe' },
    }
  })
  const logo = await new SchoolIdentity().openOwnLogo()
  const { pdf, zones } = await printSheets(
    await composeForm(form, ruleOf(answers)),
    printed,
    logo,
    {
      hasGuide: printed.length > 1,
    }
  )
  for (const [index, { isLarge }] of printed.entries())
    if (!isDeepStrictEqual(zones[index], form.zones[isLarge ? 'large' : 'normal']))
      throw new Error('The boxes of this form have moved since its first print')
  return pdf
}
