import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { DateTime } from 'luxon'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import {
  FormIncomplete,
  FormPrinted,
  NothingToPrint,
  TooManyAnswers,
} from '#exceptions/form_exceptions'
import {
  ChangedMeanwhile,
  ReferenceNotFound,
  StructureNotFound,
} from '#exceptions/structure_exceptions'
import ElectiveSetting from '#models/elective_setting'
import Form, { type FormZones } from '#models/form'
import FormOption from '#models/form_option'
import FormSheet from '#models/form_sheet'
import Level from '#models/level'
import SchoolYear from '#models/school_year'
import Subject from '#models/subject'
import { bulkInsert } from '#services/bulk_insert'
import { byLabel } from '#services/names'
import { composeForm, type FormText } from '#services/paper_forms/form_text'
import {
  drawSheet,
  MOST_OPTIONS,
  type PrintedSheet,
  printSheets,
} from '#services/paper_forms/print_sheets'
import { drawSheetNumber, shortNumber } from '#services/paper_forms/sheet_number'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import SchoolIdentity from '#services/school_identity'
import { lockRow } from '#services/structure_change'
import { readPlacements } from '#services/year_placements'

type Log = (target: Target, grants: Grant[]) => Promise<void>

interface Answers {
  count: number
  options: PrintedSheet['options']
}

const EXAMPLE = { name: 'Camille Exemple', className: '2de A' }

/**
 * What the pupils of a level can choose for a year, from the settings of its groups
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
  const options = subjects.toSorted(byLabel).map(({ id, name }) => ({ id, label: name }))
  return { count: setting?.blocks ?? 0, options }
}

/**
 * The answers of a form: those of its level until it is printed, and then those on the paper
 */
async function answersOf(form: Form, client?: QueryClientContract): Promise<Answers> {
  if (form.choiceCount === null) return readOffer(form.schoolYearId, form.levelId, client)
  const rows = await FormOption.query({ client }).where('formId', form.id).orderBy('position')
  return {
    count: form.choiceCount,
    options: rows.map(({ subjectId, label }) => ({ id: subjectId, label })),
  }
}

function checkAnswers({ count, options }: Answers, isLarge = false) {
  if (count === 0 || options.length < count) throw new FormIncomplete()
  if (options.length > MOST_OPTIONS[isLarge ? 'large' : 'normal']) throw new TooManyAnswers()
}

/**
 * A form as it is read. The number of sheets only counts the pupils whom the reader follows.
 */
async function describe(form: Form, rights: Rights) {
  const sheets = await FormSheet.query()
    .where('formId', form.id)
    .where(rights.pupils('form.manage', 'pupil_id'))
    .count('* as total')
  const { id, version, levelId, title, question, isSigned, giveBackTo, giveBackOn } = form
  return {
    ...{ id, version, levelId, title, question, isSigned, giveBackTo, giveBackOn },
    printedAt: form.printedAt?.toUTC().toISO() ?? null,
    sheetCount: Number(sheets[0].$extras.total),
  }
}

export async function readForms(yearId: string, rights: Rights) {
  if (!(await SchoolYear.find(yearId))) throw new StructureNotFound()
  const forms = await Form.query().where('schoolYearId', yearId).orderBy('createdAt').orderBy('id')
  return Promise.all(forms.map((form) => describe(form, rights)))
}

/**
 * A form with its answers, and the sheets of the pupils whom the reader follows
 */
export async function readForm(id: string, rights: Rights) {
  const form = await Form.find(id)
  if (!form) throw new StructureNotFound()
  const { count, options } = await answersOf(form)
  const sheets = await FormSheet.query()
    .where('formId', id)
    .where(rights.pupils('form.manage', 'pupil_id'))
  const pupils = await readPlacements(form.schoolYearId, rights, 'form.manage')
  const sheetOf = new Map(sheets.map((sheet) => [sheet.pupilId, sheet]))
  return {
    ...(await describe(form, rights)),
    ...{ count, options },
    pupils: pupils.map((pupil) => {
      const { firstName, lastName, formerClass, nextClass } = pupil
      const sheet = sheetOf.get(pupil.id)
      return {
        ...{ id: pupil.id, firstName, lastName },
        class: formerClass ?? nextClass,
        sheet: sheet
          ? { id: sheet.id, short: shortNumber(sheet.number), isLarge: sheet.isLarge }
          : null,
      }
    }),
  }
}

export async function addForm(
  yearId: string,
  { levelId, ...text }: FormText & { levelId: string },
  authorId: string,
  trx: TransactionClientContract
) {
  const { id: schoolYearId } = await lockOpenYear(yearId, trx)
  if (!(await Level.find(levelId, { client: trx }))) throw new ReferenceNotFound()
  return Form.create({ schoolYearId, levelId, authorId, version: 1, ...text }, { client: trx })
}

async function lockForm(id: string, version: number, trx: TransactionClientContract) {
  const form = await lockRow(Form, id, trx)
  if (form.version !== version) throw new ChangedMeanwhile()
  return form
}

export async function changeForm(
  id: string,
  { version, ...text }: FormText & { version: number },
  trx: TransactionClientContract
) {
  const form = await lockForm(id, version, trx)
  if (form.printedAt) throw new FormPrinted()
  return form.merge({ ...text, version: version + 1 }).save()
}

/**
 * Forgets a form that nobody has on paper.
 */
export async function removeForm(id: string, trx: TransactionClientContract) {
  const form = await lockRow(Form, id, trx)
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
  const form = await composeForm(text, answers.count)
  return { svg: await drawSheet(form, exampleOf(answers.options, isLarge), logo) }
}

/**
 * Draws one sheet of each size to learn where its boxes are. It is done before any row is locked.
 */
async function measureZones(form: Form, { count, options }: Answers): Promise<FormZones> {
  const hasLarge = options.length <= MOST_OPTIONS.large
  const sizes = hasLarge ? [false, true] : [false]
  const examples = sizes.map((isLarge) => exampleOf(options, isLarge))
  const { zones } = await printSheets(await composeForm(form, count), examples, null)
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
  const isLarge = new Set(largePupilIds)

  await transaction(async (trx) => {
    await lockOpenYear(known.schoolYearId, trx)
    const form = await lockForm(id, version, trx)
    if (!isDeepStrictEqual(await answersOf(form, trx), answers)) throw new ChangedMeanwhile()
    if (!form.printedAt) await keepPaper(form, answers, zones, trx)

    const owners = await FormSheet.query({ client: trx }).where('formId', id)
    const served = new Set(owners.map(({ pupilId }) => pupilId))
    const wanted = pupils.filter(({ id: pupilId, formerClass, nextClass }) => {
      const group = formerClass ?? nextClass
      return group && classIds.includes(group.id) && !served.has(pupilId)
    })
    if (wanted.length === 0) throw new NothingToPrint()
    const rows = wanted.map((pupil) => ({
      ...{ id: randomUUID(), formId: id, pupilId: pupil.id, number: drawSheetNumber() },
      isLarge: isLarge.has(pupil.id),
    }))
    await bulkInsert(FormSheet, rows, trx)
    await form.merge({ version: version + 1 }).save()
    const used = await rights.explainAll(
      'form.manage',
      wanted.map((pupil) => pupil.id),
      trx
    )
    for (const classId of classIds) await log(trx)({ kind: 'group', id: classId }, used)
  })
}

async function keepPaper(
  form: Form,
  { count, options }: Answers,
  zones: FormZones,
  trx: TransactionClientContract
) {
  const rows = options.map(({ id: subjectId, label }, position) => ({
    ...{ formId: form.id, subjectId, label, position },
  }))
  await FormOption.createMany(rows, { client: trx })
  await form.merge({ choiceCount: count, zones, printedAt: DateTime.now() }).save()
}

/**
 * Makes the file of the sheets that were given, in the order of the classes and of the names. The
 * same sheet always has the same number, and its boxes the same places as the first time.
 */
export async function printForm(
  id: string,
  rights: Rights,
  isKept: (sheet: { id: string; classId: string | null }) => boolean
) {
  const form = await Form.find(id)
  if (!form?.zones) throw new NothingToPrint()
  const sheets = await FormSheet.query().where('formId', id)
  const sheetOf = new Map(sheets.map((sheet) => [sheet.pupilId, sheet]))
  const pupils = await readPlacements(form.schoolYearId, rights, 'form.manage')
  const kept = pupils
    .map((pupil) => ({
      ...{ pupil, sheet: sheetOf.get(pupil.id) },
      group: pupil.formerClass ?? pupil.nextClass,
    }))
    .filter(({ sheet, group }) => sheet && isKept({ id: sheet.id, classId: group?.id ?? null }))
    .toSorted((a, b) => byLabel({ name: a.group?.name ?? '' }, { name: b.group?.name ?? '' }))
  if (kept.length === 0) throw new NothingToPrint()

  const { count, options } = await answersOf(form)
  const printed = kept.map(({ pupil, sheet, group }) => ({
    ...{ number: sheet!.number, isLarge: sheet!.isLarge, options },
    recipient: {
      name: `${pupil.firstName} ${pupil.lastName}`,
      className: group?.name ?? 'sans classe',
    },
  }))
  const logo = await new SchoolIdentity().openOwnLogo()
  const { pdf, zones } = await printSheets(await composeForm(form, count), printed, logo, {
    hasGuide: printed.length > 1,
  })
  for (const [index, { isLarge }] of printed.entries())
    if (!isDeepStrictEqual(zones[index], form.zones[isLarge ? 'large' : 'normal']))
      throw new Error('The boxes of this form have moved since its first print')
  return { pdf, pupilIds: kept.map(({ pupil }) => pupil.id) }
}
