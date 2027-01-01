import type { PageReading, SheetZone, UnreadableReason } from '#contracts/paper_forms'
import { findBlots } from './blots.ts'
import { decideBoxes, findShift, measureZone } from './boxes.ts'
import { readCodes } from './codes.ts'
import { darkPart, measureInk, type Picture } from './ink.ts'
import { BLANK_DARK, BOXES, SIGNATURE } from './limits.ts'
import { AS_IT_CAME, drawPage } from './draw.ts'
import { straighten } from './straighten.ts'

/**
 * Gives the zones of a sheet from its number, or nothing when it is not expected here
 */
export type FindZones = (number: string) => SheetZone[] | undefined

/**
 * What was read on a page, and its picture for the person who checks it. There is none for a blank
 * page, nor for a sheet that is not expected here: it can come from another form.
 */
export interface ReadPage {
  reading: PageReading
  picture: Buffer | null
}

/**
 * Reads one page, whatever its turn. What is not sure is said, and never guessed.
 */
export async function readPage(
  scanned: Picture,
  page: number,
  findZones: FindZones
): Promise<ReadPage> {
  const codes = await readCodes(scanned)
  const [number, other] = new Set(codes.map((code) => code.number))
  const ink = measureInk(scanned)
  const refuse = (reason: UnreadableReason, found: string | null): ReadPage => ({
    reading: { page, status: 'unreadable', reason, number: found },
    picture: drawPage(ink, AS_IT_CAME),
  })
  if (!number) {
    const isBlank = darkPart(ink, BOXES.darkInk) < BLANK_DARK
    return isBlank ? { reading: { page, status: 'blank' }, picture: null } : refuse('code', null)
  }
  if (other) return refuse('several', null)
  const zones = findZones(number)
  if (!zones) return { reading: { page, status: 'unknown', number }, picture: null }

  const place = straighten(findBlots(ink), codes.slice(0, 2), zones)
  if (typeof place === 'string') return refuse(place, number)
  const options = zones.filter(({ kind }) => kind === 'option')
  const shift = findShift(ink, place, options)
  if (!shift) return refuse('distorted', number)
  const signature = zones.find(({ kind }) => kind === 'signature')
  return {
    reading: {
      ...{ page, status: 'read', number },
      boxes: decideBoxes(options.map((zone) => measureZone(ink, place, zone, shift))),
      isSigned: signature
        ? measureZone(ink, place, signature, shift, SIGNATURE.edgeMm).dark > SIGNATURE.dark
        : null,
    },
    picture: drawPage(ink, place),
  }
}
