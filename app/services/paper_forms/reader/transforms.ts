export type Point = [number, number]

/**
 * The same point on the sheet, in millimetres, and on the picture, in pixels
 */
export interface Link {
  paper: Point
  picture: Point
}

/**
 * x' = a·x + b·y + c and y' = d·x + e·y + f
 */
export type Transform = [number, number, number, number, number, number]

export const warp = ([a, b, c, d, e, f]: Transform, [x, y]: Point): Point => [
  a * x + b * y + c,
  d * x + e * y + f,
]

/**
 * Mean distance, in pixels, between where the points are and where they should be
 */
export function distance(transform: Transform, links: Link[]): number {
  const distances = links.map(({ paper, picture }) => {
    const [x, y] = warp(transform, paper)
    return Math.hypot(x - picture[0], y - picture[1])
  })
  return distances.reduce((sum, one) => sum + one, 0) / Math.max(1, links.length)
}

const determinant = ([[a, b, c], [d, e, f], [g, h, i]]: number[][]) =>
  a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)

/**
 * Solves three equations with the rule of Cramer
 */
function solve(left: number[][], right: number[]): number[] {
  const whole = determinant(left)
  return [0, 1, 2].map((column) => {
    const replaced = left.map((row, index) =>
      row.map((value, place) => (place === column ? right[index] : value))
    )
    return determinant(replaced) / whole
  })
}

/**
 * The turn, the stretch and the move that fit these points best, with the least squares
 */
export function fitTransform(links: Link[]): Transform {
  const known = links.map(({ paper }) => [...paper, 1])
  const left = [0, 1, 2].map((row) =>
    [0, 1, 2].map((column) => known.reduce((sum, one) => sum + one[row] * one[column], 0))
  )
  const rightOf = (axis: 0 | 1) =>
    [0, 1, 2].map((row) =>
      known.reduce((sum, one, index) => sum + one[row] * links[index].picture[axis], 0)
    )
  return [...solve(left, rightOf(0)), ...solve(left, rightOf(1))] as Transform
}
