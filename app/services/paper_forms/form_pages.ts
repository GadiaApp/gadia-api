import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { SheetZone } from '#contracts/paper_forms'
import type { Grant } from '#contracts/rights'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Form from '#models/form'
import FormPage from '#models/form_page'
import FormScan from '#models/form_scan'
import FormSheet from '#models/form_sheet'
import FamilyService from '#services/family_service'
import FileService from '#services/file_service'
import { groupBy } from '#services/group_by'
import { describeName } from '#services/names'
import { answersOf, followsSchool } from '#services/paper_forms/forms'
import { shortNumber } from '#services/paper_forms/sheet_number'
import type { Rights } from '#services/rights_service'

const PAPER_MM = { width: 210, height: 297 }

/**
 * The pictures of a form without signatures have no use long after it is closed
 */
const KEPT_AFTER_CLOSE = { days: 30 }

export type PageRole = 'read' | 'review' | 'duplicate' | 'unreadable' | 'unknown' | 'blank'

/**
 * What a page became. It is read from its sheet each time: the roles always add up to the pages.
 */
function roleOf(page: FormPage, sheets: Map<string, FormSheet>): PageRole {
  const sheet = page.sheetId && sheets.get(page.sheetId)
  if (!sheet) return page.status === 'read' ? 'unreadable' : page.status
  if (sheet.review) return 'review'
  return sheet.pageId === page.id ? 'read' : 'duplicate'
}

/**
 * A pile can hold any pupil: only who scanned it, or who follows the whole school, opens the pages
 * that nobody is linked to.
 */
const ownsScan = ({ authorId }: FormScan, rights: Rights) =>
  followsSchool(rights) || authorId === rights.personId

/**
 * The scans of a form, how far they are, and what each page became
 */
export async function readScans(formId: string, rights: Rights) {
  if (!(await Form.find(formId))) throw new StructureNotFound()
  const scans = await FormScan.query().where('formId', formId).orderBy('createdAt').orderBy('id')
  const own = scans.filter((scan) => ownsScan(scan, rights))
  const pages = await FormPage.query()
    .whereIn(
      'scanId',
      own.map(({ id }) => id)
    )
    .orderBy('position')
  const rows = await FormSheet.query().where('formId', formId)
  const sheets = new Map(rows.map((sheet) => [sheet.id, sheet]))
  const pagesOf = groupBy(pages, ({ scanId }) => scanId)
  return own.map((scan) => {
    const { id, name, state, problem, pagesRead, pageCount, createdAt } = scan
    return {
      ...{ id, name, state, problem, pagesRead, pageCount },
      createdAt: createdAt.toUTC().toISO()!,
      pages: pagesOf(id).map((page) => ({
        ...{ id: page.id, position: page.position, reason: page.reason },
        role: roleOf(page, sheets),
        sheetId: page.sheetId,
      })),
    }
  })
}

const onPaper = ({ kind, name, x, y, width, height }: SheetZone) => ({
  ...{ kind, name },
  x: x / PAPER_MM.width,
  y: y / PAPER_MM.height,
  width: width / PAPER_MM.width,
  height: height / PAPER_MM.height,
})

/**
 * Tells why somebody can read the answer of a pupil, or nothing. Their own family is out of reach.
 */
async function openPupil(pupilId: string, rights: Rights): Promise<Grant | null> {
  const family = await new FamilyService().relativesOf(rights.personId)
  if (pupilId === rights.personId || family.has(pupilId)) return null
  return rights.explain('form.manage', pupilId)
}

/**
 * A sheet beside its pictures, for the person who decides. Places are parts of the picture.
 */
export async function readSheet(id: string, rights: Rights) {
  const sheet = await FormSheet.query().where({ id }).preload('pupil').preload('form').first()
  const grant = sheet && (await openPupil(sheet.pupilId, rights))
  if (!sheet || !grant) return { pupilId: sheet?.pupilId ?? null, grant: null, content: null }
  const { form, version, isLarge, review, answer, pageId } = sheet
  const pages = await FormPage.query().where('sheetId', id).preload('scan').orderBy('createdAt')
  const { count, options } = await answersOf(form)
  const content = {
    ...{ id, version, review, pageId, count, options },
    pupil: describeName(sheet.pupil),
    short: shortNumber(sheet.number),
    answerIds: answer,
    zones: (isLarge ? form.zones!.large : form.zones!.normal)!
      .filter(({ kind }) => kind === 'option' || kind === 'signature')
      .map(onPaper),
    pages: pages.map(({ id: key, position, status, boxes, isSigned, imageId, scan }) => ({
      ...{ id: key, position, scanName: scan.name, boxes, isSigned },
      isStraight: status === 'read',
      hasPicture: imageId !== null,
    })),
  }
  return { pupilId: sheet.pupilId, grant, content }
}

/**
 * Opens the picture of a page. One that is linked to a pupil follows the rights on this pupil.
 */
export async function openPicture(id: string, rights: Rights) {
  const page = await FormPage.query().where({ id }).preload('sheet').preload('scan').first()
  const pupilId = page?.sheet?.pupilId ?? null
  if (!page?.imageId) return { pupilId, grants: [], picture: null }
  const grant = pupilId && (await openPupil(pupilId, rights))
  const ofPile = !pupilId && ownsScan(page.scan, rights) ? rights.of('form.manage') : []
  const grants = grant ? [grant] : ofPile
  if (grants.length === 0) return { pupilId, grants, picture: null }
  return { pupilId, grants, picture: await new FileService().read(page.imageId) }
}

/**
 * Erases the pictures once they prove nothing any more: when the year that they prepare starts, and
 * one month after the form is closed when nobody signed it.
 */
export async function purgePictures(day: string): Promise<number> {
  const limit = DateTime.fromISO(day, { zone: 'utc' }).minus(KEPT_AFTER_CLOSE).toJSDate()
  const forms = db
    .from('forms')
    .join('school_years', 'school_years.id', 'forms.school_year_id')
    .where((over) =>
      over
        .where('school_years.starts_on', '<=', day)
        .orWhere((closed) => closed.where('forms.is_signed', false).where('closed_at', '<', limit))
    )
    .select('forms.id')
  const scans = await FormScan.query().whereIn('formId', forms)
  const ids = scans.map(({ id }) => id)
  const pages = await FormPage.query().whereIn('scanId', ids).whereNotNull('imageId')
  const files = new FileService()
  for (const { imageId } of pages) await files.remove(imageId!)
  for (const { fileId } of scans) if (fileId) await files.remove(fileId)
  await FormPage.query().whereIn('scanId', ids).update({ imageId: null })
  await FormScan.query().whereIn('id', ids).update({ fileId: null })
  return pages.length
}
