import { readFile } from 'node:fs/promises'
import { type PDFiumDocument, PDFiumLibrary, type PDFiumPage } from '@hyzyla/pdfium'
import type { ScanProblem } from '#contracts/paper_forms'
import type { Picture } from './ink.ts'
import { DPI, LEAST_DPI, PAGE_POINTS } from './limits.ts'

/**
 * The whole file is refused
 */
export class ScanFailure extends Error {
  readonly problem: ScanProblem

  constructor(problem: ScanProblem) {
    super(problem)
    this.problem = problem
  }
}

async function open(file: string): Promise<PDFiumDocument> {
  const library = await PDFiumLibrary.init()
  try {
    return await library.loadDocument(await readFile(file))
  } catch (error) {
    const isLocked = error instanceof Error && /password|security/i.test(error.message)
    throw new ScanFailure(isLocked ? 'locked' : 'broken')
  }
}

/**
 * Precision of the largest picture of a page, or nothing for a page that was drawn. The longest sides
 * are compared, because a copier can turn its pictures.
 */
async function measureDpi(page: PDFiumPage, longest: number): Promise<number | null> {
  let widest = 0
  for (const one of page.objects()) {
    if (one.type !== 'image') continue
    const { width, height } = await one.getImageDataRaw()
    widest = Math.max(widest, width, height)
  }
  return widest ? (widest * 72) / longest : null
}

/**
 * Draws the pages one after the other, without keeping them. A page that is no sheet of paper comes
 * without its picture. A scan that is not precise enough stops everything: its boxes could be misread.
 */
export async function* openPages(file: string, mostPages: number): AsyncGenerator<Picture | null> {
  const document = await open(file)
  if (document.getPageCount() > mostPages) throw new ScanFailure('too_many_pages')
  for (const page of document.pages()) {
    const { originalWidth, originalHeight } = page.getOriginalSize()
    const sides = [originalWidth, originalHeight]
    if (sides.some((side) => !(side >= PAGE_POINTS.least && side <= PAGE_POINTS.most))) yield null
    else {
      const dpi = await measureDpi(page, Math.max(...sides))
      if (dpi !== null && dpi < LEAST_DPI) throw new ScanFailure('too_coarse')
      const drawn = await page.render({ scale: DPI / 72, colorSpace: 'Gray' })
      yield { width: drawn.width, height: drawn.height, data: drawn.data }
    }
    page.close()
  }
}
