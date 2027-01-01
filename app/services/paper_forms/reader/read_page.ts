import type { PageReading, SheetZone } from '#contracts/paper_forms'
import { findBlots } from './blots.ts'
import { decideBoxes, findShift, measureZone } from './boxes.ts'
import { readCodes } from './codes.ts'
import { darkPart, measureInk, type Picture } from './ink.ts'
import { BLANK_DARK, BOXES, SIGNATURE } from './limits.ts'
import { straighten } from './straighten.ts'

/**
 * Gives the zones of a sheet from its number, or nothing when it is not expected here
 */
export type FindZones = (number: string) => SheetZone[] | undefined

/**
 * Reads one page, whatever its turn. What is not sure is said, and never guessed.
 */
export async function readPage(
  picture: Picture,
  page: number,
  findZones: FindZones
): Promise<PageReading> {
  const codes = await readCodes(picture)
  const [number, other] = new Set(codes.map((code) => code.number))
  const ink = measureInk(picture)
  if (!number) {
    if (darkPart(ink, BOXES.darkInk) < BLANK_DARK) return { page, status: 'blank' }
    return { page, status: 'unreadable', reason: 'code', number: null }
  }
  if (other) return { page, status: 'unreadable', reason: 'several', number: null }
  const zones = findZones(number)
  if (!zones) return { page, status: 'unknown', number }

  const place = straighten(findBlots(ink), codes.slice(0, 2), zones)
  if (typeof place === 'string') return { page, status: 'unreadable', reason: place, number }
  const options = zones.filter(({ kind }) => kind === 'option')
  const shift = findShift(ink, place, options)
  if (!shift) return { page, status: 'unreadable', reason: 'distorted', number }
  const signature = zones.find(({ kind }) => kind === 'signature')
  return {
    ...{ page, status: 'read', number },
    boxes: decideBoxes(options.map((zone) => measureZone(ink, place, zone, shift))),
    isSigned: signature
      ? measureZone(ink, place, signature, shift, SIGNATURE.edgeMm).dark > SIGNATURE.dark
      : null,
  }
}
