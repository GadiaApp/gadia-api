import type { ReadBox, SheetZone } from '#contracts/paper_forms'
import { type Ink, inkAt } from './ink.ts'
import { BOXES, PLACE } from './limits.ts'
import { type Point, type Transform, warp } from './transforms.ts'

/**
 * What is inside a box: its mean ink, and its part of dark points
 */
export interface Measure {
  name: string
  ink: number
  dark: number
}

const OUTLINE_MIDDLE_MM = 0.15
const SEARCH_MM = 0.9
const SEARCH_STEP_MM = 0.15
const MOVES = Array.from(
  { length: Math.round((2 * SEARCH_MM) / SEARCH_STEP_MM) + 1 },
  (_, index) => index * SEARCH_STEP_MM - SEARCH_MM
)

const mean = (values: number[]) => values.reduce((sum, one) => sum + one, 0) / values.length

const ascending = (values: number[]) => [...values].sort((a, b) => a - b)

function outlineInk(ink: Ink, place: Transform, zone: SheetZone, [aside, down]: Point): number {
  const { width, height } = zone
  const near = OUTLINE_MIDDLE_MM
  const values: number[] = []
  for (let along = 0.3; along < width - 0.3; along += 0.25)
    for (const [x, y] of [
      [along, near],
      [along, height - near],
      [near, along],
      [width - near, along],
    ])
      values.push(inkAt(ink, warp(place, [zone.x + x + aside, zone.y + y + down])))
  return mean(values)
}

/**
 * Finds the last tenths of a millimetre: the shift with which the outlines of the boxes fit best. The
 * darkest ones do not count, because a blackened box fits everywhere. Nothing when they fit nowhere.
 */
export function findShift(ink: Ink, place: Transform, options: SheetZone[]): Point | null {
  const inksAt = (shift: Point) =>
    ascending(options.map((zone) => outlineInk(ink, place, zone, shift)))
  const clear = Math.ceil(options.length * 0.7)
  const tries = MOVES.flatMap((aside) => MOVES.map((down): Point => [aside, down]))
  const scores = tries.map((shift) => mean(inksAt(shift).slice(0, clear)))
  const best = tries[scores.indexOf(Math.max(...scores))]
  const inks = inksAt(best)
  return inks[Math.floor(inks.length / 2)] < PLACE.outlineInk ? null : best
}

/**
 * Measures the inside of a zone, without its printed outline.
 */
export function measureZone(
  ink: Ink,
  place: Transform,
  zone: SheetZone,
  [aside, down]: Point
): Measure {
  const { outlineMm, stepMm, darkInk } = BOXES
  let sum = 0
  let dark = 0
  let count = 0
  for (let y = outlineMm; y <= zone.height - outlineMm; y += stepMm)
    for (let x = outlineMm; x <= zone.width - outlineMm; x += stepMm) {
      const value = inkAt(ink, warp(place, [zone.x + x + aside, zone.y + y + down]))
      sum += value
      if (value > darkInk) dark++
      count++
    }
  return { name: zone.name, ink: sum / count, dark: dark / count }
}

/**
 * Says what each box is, from all those of the sheet. A blackened box is sure. A lighter mark, such as
 * a cross, only counts when all the marks look alike: beside a blackened box, it may be badly erased.
 */
export function decideBoxes(measures: Measure[]): ReadBox[] {
  const lightest = ascending(measures.map(({ ink }) => ink))
  const background = Math.min(0.1, lightest[Math.floor(lightest.length / 4)] ?? 0)
  const isEmpty = ({ ink, dark }: Measure) =>
    ink - background < BOXES.emptyInk && dark < BOXES.emptyDark
  const marks = measures.filter((one) => !isEmpty(one)).map(({ dark }) => dark)
  const darkest = Math.max(...marks)
  const likeness = darkest >= BOXES.filled ? BOXES.likenessToFilled : BOXES.likeness
  const areAlike = Math.min(...marks) >= Math.max(BOXES.lightestMark, likeness * darkest)
  return measures.map((one) => {
    if (isEmpty(one)) return { name: one.name, state: 'empty' }
    const isSure = one.dark >= BOXES.filled || areAlike
    return { name: one.name, state: isSure ? 'chosen' : 'doubtful' }
  })
}
