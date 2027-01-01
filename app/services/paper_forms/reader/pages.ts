import { readFile } from 'node:fs/promises'
import { type PDFiumDocument, PDFiumLibrary, type PDFiumPage } from '@hyzyla/pdfium'
import type { ScanProblem } from '#contracts/paper_forms'
import type { Picture } from './ink.ts'
import { DPI, DRAWING_DPI, LEAST_DPI, PAGE_POINTS } from './limits.ts'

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
 * Precision of the scan on a page, or nothing for a page that was drawn. All the pictures count
 * together, because some copiers cut a page into strips.
 */
async function measureDpi(page: PDFiumPage, squareInches: number): Promise<number | null> {
  let points = 0
  for (const one of page.objects()) {
    if (one.type !== 'image') continue
    const { width, height } = await one.getImageDataRaw()
    points += width * height
  }
  const dpi = Math.sqrt(points / squareInches)
  return dpi < DRAWING_DPI ? null : dpi
}

/**
 * Opens a scan, and says how many pages it has.
 */
export async function openPages(file: string, mostPages: number) {
  const document = await open(file)
  const count = document.getPageCount()
  if (count > mostPages) throw new ScanFailure('too_many_pages')
  return { count, pages: drawPages(document) }
}

/**
 * Draws the pages one after the other, without keeping them. A page that is no sheet of paper comes
 * without its picture. A scan that is not precise enough stops everything: its boxes could be misread.
 */
async function* drawPages(document: PDFiumDocument): AsyncGenerator<Picture | null> {
  for (const page of document.pages()) {
    const { originalWidth, originalHeight } = page.getOriginalSize()
    const sides = [originalWidth, originalHeight]
    if (sides.some((side) => !(side >= PAGE_POINTS.least && side <= PAGE_POINTS.most))) yield null
    else {
      const dpi = await measureDpi(page, (originalWidth * originalHeight) / 72 ** 2)
      if (dpi !== null && dpi < LEAST_DPI) throw new ScanFailure('too_coarse')
      const drawn = await page.render({ scale: DPI / 72, colorSpace: 'Gray' })
      yield { width: drawn.width, height: drawn.height, data: drawn.data }
    }
    page.close()
  }
}
