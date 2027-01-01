import type { Ink } from './ink.ts'
import { BOXES } from './limits.ts'

/**
 * A black shape, in pixels: its middle, its size and how many points are dark
 */
export interface Blot {
  x: number
  y: number
  width: number
  height: number
  area: number
}

/**
 * Half the points are enough to find a shape of 6 mm, and four times faster
 */
const STEP = 2

function findDark({ width: full, data }: Ink, width: number, height: number) {
  const dark = new Uint8Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[STEP * (y * full + x)] > BOXES.darkInk) dark[y * width + x] = 1
  return dark
}

/**
 * Finds all the black shapes of a page. Points that touch by a side belong to the same one.
 */
export function findBlots(ink: Ink): Blot[] {
  const width = Math.floor(ink.width / STEP)
  const height = Math.floor(ink.height / STEP)
  const dark = findDark(ink, width, height)
  const waiting = new Int32Array(width * height)
  const blots: Blot[] = []
  for (let start = 0; start < dark.length; start++) {
    if (!dark[start]) continue
    const edge = { left: width, right: 0, top: height, bottom: 0 }
    let area = 0
    let count = 1
    waiting[0] = start
    dark[start] = 0
    const visit = (index: number, isInside: boolean) => {
      if (!isInside || !dark[index]) return
      dark[index] = 0
      waiting[count++] = index
    }
    while (count > 0) {
      const index = waiting[--count]
      const x = index % width
      const y = Math.floor(index / width)
      area++
      edge.left = Math.min(edge.left, x)
      edge.right = Math.max(edge.right, x)
      edge.top = Math.min(edge.top, y)
      edge.bottom = Math.max(edge.bottom, y)
      visit(index - 1, x > 0)
      visit(index + 1, x < width - 1)
      visit(index - width, y > 0)
      visit(index + width, y < height - 1)
    }
    blots.push({
      x: (STEP * (edge.left + edge.right + 1)) / 2,
      y: (STEP * (edge.top + edge.bottom + 1)) / 2,
      width: STEP * (edge.right - edge.left + 1),
      height: STEP * (edge.bottom - edge.top + 1),
      area: STEP * STEP * area,
    })
  }
  return blots
}
