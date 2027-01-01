/**
 * Every number that the reader depends on. They were chosen on sheets damaged by a program, and no
 * real scan has confirmed them yet: change them here, and run the tests again.
 */

/**
 * Precision at which the pages are drawn, and least precision of a scan. A copier set to 200 dots
 * can give a little less.
 */
export const DPI = 200
export const LEAST_DPI = 190
export const PIXELS_PER_MM = DPI / 25.4

/**
 * A page outside these sizes, in points, is not a sheet. It is not even drawn. On an A3 page, two
 * sheets side by side could be taken for one.
 */
export const PAGE_POINTS = { least: 300, most: 1010 }

/**
 * Below this precision, the pictures of a page are only logos on a drawing, and not a scan
 */
export const DRAWING_DPI = 50

export const BOXES = {
  /**
   * What is measured starts this far from the edge of the box: its printed outline does not count
   */
  outlineMm: 0.7,
  stepMm: 0.1,

  /**
   * Ink of a point, from 0 to 1, from which it is dark. A shadow left by a rubber stays below.
   */
  darkInk: 0.5,

  /**
   * Below both, the box is empty: mean ink, and part of dark points
   */
  emptyInk: 0.045,
  emptyDark: 0.02,

  /**
   * Part of dark points from which a box is blackened for sure
   */
  filled: 0.8,

  /**
   * A lighter mark, such as a cross, only counts when all the marks of the sheet look alike
   */
  lightestMark: 0.13,
  likeness: 0.55,

  /**
   * Beside a blackened box, a lighter one may be badly erased: it has to be nearly as dark
   */
  likenessToFilled: 0.8,
}

/**
 * Part of dark points in its frame from which a sheet is signed. The frame is far from the boxes that
 * give the exact place: what is near its edge can be its own outline, and does not count.
 */
export const SIGNATURE = { dark: 0.004, edgeMm: 2 }

export const PLACE = {
  markerMm: { least: 4.8, most: 7.6 },

  /**
   * How far a marker can be from where the QR code says it is
   */
  markerAwayMm: 12,

  /**
   * How far the page can be from its drawing, once straightened
   */
  worstFitMm: 0.9,

  /**
   * Mean ink of the printed outlines, where they have to be. Below, the boxes are not there.
   */
  outlineInk: 0.3,
}

/**
 * Part of dark points below which a page without any code is blank
 */
export const BLANK_DARK = 0.002
