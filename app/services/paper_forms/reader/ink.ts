/**
 * A page in shades of grey: 0 is black, 255 is white
 */
export interface Picture {
  width: number
  height: number
  data: Uint8Array
}

/**
 * The ink of each point, from 0, the paper around it, to 1, the black of the page
 */
export interface Ink {
  width: number
  height: number
  data: Float32Array
}

/**
 * Side, in pixels, of the squares in which the white of the paper is measured
 */
const PATCH = 32

/**
 * A black closer than this to the white would turn the dust of a blank page into ink
 */
const LEAST_CONTRAST = 30
const WHITE_PART = 0.6
const BLACK_PART = 0.005

function valueAt(histogram: Uint32Array, part: number, total: number): number {
  let seen = 0
  for (const [value, count] of histogram.entries()) {
    seen += count
    if (seen >= part * total) return value
  }
  return 255
}

function measurePatches({ width, height, data }: Picture, columns: number, rows: number) {
  const whites = new Float32Array(columns * rows)
  const histogram = new Uint32Array(256)
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      histogram.fill(0)
      const right = Math.min(width, (column + 1) * PATCH)
      const bottom = Math.min(height, (row + 1) * PATCH)
      for (let y = row * PATCH; y < bottom; y++)
        for (let x = column * PATCH; x < right; x++) histogram[data[y * width + x]]++
      const total = (right - column * PATCH) * (bottom - row * PATCH)
      whites[row * columns + column] = valueAt(histogram, WHITE_PART, total)
    }
  return whites
}

/**
 * The white of the paper, square by square: a grey copy, or a shadow on one side, changes nothing. A
 * square that is all black takes the white of those around it.
 */
function measurePaper(picture: Picture, columns: number, rows: number) {
  const whites = measurePatches(picture, columns, rows)
  return whites.map((_, index) => {
    const around: number[] = []
    for (let row = Math.floor(index / columns) - 2; row <= Math.floor(index / columns) + 2; row++)
      for (let column = (index % columns) - 2; column <= (index % columns) + 2; column++)
        if (row >= 0 && column >= 0 && row < rows && column < columns)
          around.push(whites[row * columns + column])
    return around.sort((a, b) => a - b)[Math.floor(around.length * WHITE_PART)]
  })
}

export function measureInk(picture: Picture): Ink {
  const { width, height, data } = picture
  const columns = Math.ceil(width / PATCH)
  const whites = measurePaper(picture, columns, Math.ceil(height / PATCH))
  const histogram = new Uint32Array(256)
  for (const value of data) histogram[value]++
  const black = valueAt(histogram, BLACK_PART, data.length)
  const ink = new Float32Array(data.length)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const white = whites[Math.floor(y / PATCH) * columns + Math.floor(x / PATCH)]
      const index = y * width + x
      const share = (white - data[index]) / Math.max(LEAST_CONTRAST, white - black)
      ink[index] = Math.max(0, Math.min(1, share))
    }
  return { width, height, data: ink }
}

/**
 * The ink at a point, or none outside the page
 */
export function inkAt({ width, height, data }: Ink, [x, y]: [number, number]): number {
  const [column, row] = [Math.round(x), Math.round(y)]
  if (column < 0 || row < 0 || column >= width || row >= height) return 0
  return data[row * width + column]
}

export function darkPart({ data }: Ink, darkInk: number): number {
  let dark = 0
  for (const value of data) if (value > darkInk) dark++
  return dark / data.length
}
