import type { SheetZone, UnreadableReason } from '#contracts/paper_forms'
import type { Blot } from './blots.ts'
import type { Code } from './codes.ts'
import { PIXELS_PER_MM, PLACE } from './limits.ts'
import {
  distance,
  fitTransform,
  type Link,
  type Point,
  type Transform,
  warp,
} from './transforms.ts'

/**
 * Least part of a full marker that is black, and bounds for the hollow one
 */
const FULL = 0.82
const HOLLOW = 0.5
const LEAST_MARKERS = 3

const middle = ({ x, y, width, height }: SheetZone): Point => [x + width / 2, y + height / 2]

const corners = ({ x, y, width, height }: SheetZone): Point[] => [
  [x, y],
  [x + width, y],
  [x + width, y + height],
  [x, y + height],
]

const linkCode = (code: Code, zone: SheetZone): Link[] =>
  corners(zone).map((paper, index) => ({ paper, picture: code.corners[index] }))

function isMarker({ width, height, area }: Blot, isHollow: boolean): boolean {
  const { least, most } = PLACE.markerMm
  const isRightSize = [width, height].every(
    (side) => side > least * PIXELS_PER_MM && side < most * PIXELS_PER_MM
  )
  const black = area / (width * height)
  return isRightSize && (isHollow ? black > HOLLOW && black < FULL : black >= FULL)
}

/**
 * Looks for each marker only where the code says that it is: a blackened box is never taken for one.
 */
function linkMarkers(blots: Blot[], markers: SheetZone[], guess: Transform): Link[] {
  return markers.flatMap((marker) => {
    const [x, y] = warp(guess, middle(marker))
    const [nearest] = blots
      .filter((blot) => isMarker(blot, marker.name === 'bottom-right'))
      .map((blot) => ({ blot, away: Math.hypot(blot.x - x, blot.y - y) }))
      .filter(({ away }) => away < PLACE.markerAwayMm * PIXELS_PER_MM)
      .sort((a, b) => a.away - b.away)
    return nearest
      ? [{ paper: middle(marker), picture: [nearest.blot.x, nearest.blot.y] satisfies Point }]
      : []
  })
}

/**
 * The codes of a sheet are the same: each one is tried at each printed place
 */
function guessPlaces(codes: Code[], printed: SheetZone[]): Transform[] {
  const [first, second] = codes
  if (!second) return printed.map((zone) => fitTransform(linkCode(first, zone)))
  return [printed, [...printed].reverse()].map(([one, other]) =>
    fitTransform([...linkCode(first, one), ...linkCode(second, other)])
  )
}

/**
 * Finds where the sheet is on the page: its turn, its size and its shift. The codes give a first
 * idea, the corner marks the exact place, and the codes then have to agree with it.
 */
export function straighten(
  blots: Blot[],
  codes: Code[],
  zones: SheetZone[]
): Transform | Extract<UnreadableReason, 'marks' | 'distorted'> {
  const markers = zones.filter(({ kind }) => kind === 'marker')
  const printed = zones.filter(({ kind }) => kind === 'code')
  const [best] = guessPlaces(codes, printed)
    .map((guess) => ({ guess, links: linkMarkers(blots, markers, guess) }))
    .sort(
      (a, b) =>
        b.links.length - a.links.length || distance(a.guess, a.links) - distance(b.guess, b.links)
    )
  if (!best || best.links.length < LEAST_MARKERS) return 'marks'
  const place = fitTransform(best.links)
  const worst = PLACE.worstFitMm * PIXELS_PER_MM
  const isWhereItIs = (code: Code) =>
    printed.some((zone) => distance(place, linkCode(code, zone)) < worst)
  const isStraight = distance(place, best.links) < worst && codes.every(isWhereItIs)
  return isStraight ? place : 'distorted'
}
