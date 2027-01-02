import { setTimeout } from 'node:timers/promises'
import { test } from '@japa/runner'
import type { AnswerRule, BoxState, PageReading, SheetZone } from '#contracts/paper_forms'
import { holdsOnPage, type PrintedForm, printSheets } from '#services/paper_forms/print_sheets'
import { readScan, type ScanLimits, ScanRefused } from '#services/paper_forms/read_scan'
import { decideBoxes } from '#services/paper_forms/reader/boxes'
import type { Picture } from '#services/paper_forms/reader/ink'
import { describeRule, fits, reviewReasons } from '#services/paper_forms/rules'
import { drawSheetNumber, parseCode, writeCode } from '#services/paper_forms/sheet_number'
import {
  blankPage,
  type CopierWay,
  copyPage,
  drawPages,
  GESTURES,
  makeScan,
  withFile,
} from '#tests/helpers/paper_scans'

const LONG_MS = 30_000
const THREE: AnswerRule = { kind: 'exactly', count: 3 }
const OPTIONS = ['maths', 'physics', 'biology', 'economics', 'computing', 'history'].map((id) => ({
  ...{ id, label: `Matière ${id}` },
}))
const FORM: PrintedForm = {
  school: 'Lycée d’essai',
  letterhead: ['12 rue de l’Exemple', '00 00 00 00 00'],
  title: 'Spécialités de première',
  question: 'Quelles spécialités souhaitez-vous suivre ?',
  rule: THREE,
  isSigned: true,
  giveBack: 'À rendre avant le vendredi 21 mai.',
}

const print = (count: number, form: Partial<PrintedForm> = {}, isLarge = false) => {
  const sheets = Array.from({ length: count }, () => ({
    ...{ number: drawSheetNumber(), options: OPTIONS, isLarge },
    recipient: { name: 'Zoé Œuvrard-Nuñez #read("/etc/passwd")', className: '2de C' },
  }))
  return printSheets({ ...FORM, ...form }, sheets, null).then(({ pdf, zones }) => ({
    ...{ pdf, zones },
    numbers: sheets.map(({ number }) => number),
  }))
}

const read = (
  scan: Buffer,
  zones: Map<string, SheetZone[]> = new Map(),
  limits: Partial<ScanLimits> = {}
) =>
  withFile(scan, async (file) => {
    const readings: PageReading[] = []
    for await (const { reading } of readScan(file, zones, limits)) readings.push(reading)
    return readings
  })

const problemOf = (scan: Buffer, limits?: Partial<ScanLimits>) =>
  read(scan, undefined, limits).then(
    () => null,
    (error) => (error instanceof ScanRefused ? error.problem : error)
  )

const statesOf = (reading: PageReading) =>
  reading.status === 'read'
    ? Object.fromEntries(
        reading.boxes
          .filter(({ state }) => state !== 'empty')
          .map(({ name, state }) => [name, state])
      )
    : reading

const chosen = (...names: string[]): Record<string, BoxState> =>
  Object.fromEntries(names.map((name) => [name, 'chosen']))

test.group('Paper forms | number', () => {
  test('gives back the number of its own codes only', ({ assert }) => {
    const number = drawSheetNumber()
    assert.equal(parseCode(writeCode(number)), number)
    assert.lengthOf(writeCode(number), 29)
    for (const text of ['https://example.org', `G2${number}1`, `G1${number}`, `G1${number}0`])
      assert.isNull(parseCode(text), text)
  })
})

test.group('Paper forms | decision', () => {
  const decide = (...darks: number[]) =>
    decideBoxes(darks.map((dark, index) => ({ name: String(index), ink: dark, dark }))).map(
      ({ state }) => state
    )
  const cases: { title: string; darks: number[]; states: BoxState[] }[] = [
    {
      title: 'blackened',
      darks: [0.95, 0, 0.9, 0],
      states: ['chosen', 'empty', 'chosen', 'empty'],
    },
    { title: 'crosses', darks: [0.3, 0.25, 0, 0], states: ['chosen', 'chosen', 'empty', 'empty'] },
    {
      title: 'badly erased beside blackened ones',
      darks: [0.95, 0.9, 0.6, 0],
      states: ['chosen', 'chosen', 'doubtful', 'empty'],
    },
    {
      title: 'a slip alone',
      darks: [0.05, 0, 0, 0],
      states: ['doubtful', 'empty', 'empty', 'empty'],
    },
    { title: 'nothing', darks: [0, 0, 0, 0], states: ['empty', 'empty', 'empty', 'empty'] },
  ]

  test('keeps a doubt when every mark is too light', ({ assert }) => {
    const light = { ink: 0.12, dark: 0 }
    const states = decideBoxes(['a', 'b', 'c', 'd'].map((name) => ({ name, ...light })))
    assert.deepEqual(
      states.map(({ state }) => state),
      ['doubtful', 'doubtful', 'doubtful', 'doubtful']
    )
  })

  for (const { title, darks, states } of cases)
    test(`decides: ${title}`, ({ assert }) => {
      assert.deepEqual(decide(...darks), states)
    })
})

test.group('Paper forms | rules', () => {
  const reasons = (states: BoxState[], rule: AnswerRule, isSigned: boolean | null = null) =>
    reviewReasons(
      {
        ...{ page: 1, status: 'read', number: '', isSigned },
        boxes: states.map((state) => ({ name: state, state })),
      },
      rule
    )

  test('sends to a person what does not follow the question', ({ assert }) => {
    const two: BoxState[] = ['chosen', 'chosen', 'empty']
    assert.deepEqual(reasons(two, { kind: 'exactly', count: 2 }), [])
    assert.deepEqual(reasons(two, THREE), ['count'])
    assert.deepEqual(reasons(two, { kind: 'at_most', count: 3 }), [])
    assert.deepEqual(reasons(two, { kind: 'at_most', count: 1 }), ['count'])
    assert.deepEqual(reasons([], { kind: 'any' }), [])
  })

  test('tells every reason at once', ({ assert }) => {
    assert.deepEqual(reasons(['chosen', 'doubtful'], THREE, false), ['doubt', 'count', 'signature'])
  })

  test('asks in French', ({ assert }) => {
    assert.equal(describeRule(THREE), 'Noircissez TROIS cases.')
    assert.equal(describeRule({ kind: 'exactly', count: 1 }), 'Noircissez UNE case.')
    assert.equal(describeRule({ kind: 'at_most', count: 2 }), 'Noircissez au plus DEUX cases.')
    assert.equal(
      describeRule({ ...THREE, aloneNames: ['sti'] }),
      'Noircissez TROIS cases, ou UNE seule série technologique.'
    )
  })

  test('takes a series alone, and never with something else', ({ assert }) => {
    const rule = { ...THREE, aloneNames: ['sti', 'stl'] }
    assert.isTrue(fits(['sti'], rule))
    assert.isTrue(fits(['maths', 'svt', 'ses'], rule))
    for (const wrong of [['maths'], ['sti', 'stl'], ['sti', 'maths', 'svt'], []])
      assert.isFalse(fits(wrong, rule))
  })
})

test.group('Paper forms | sheet and reader', () => {
  interface Filled {
    title: string
    fill: (page: Picture, box: (name: string) => SheetZone) => void
    way?: CopierWay
    expected: Record<string, BoxState>

    /**
     * When the copier loses the greys
     */
    inBlackAndWhite?: Record<string, BoxState>
  }
  const mark =
    (gesture: keyof typeof GESTURES, ...names: string[]): Filled['fill'] =>
    (page, box) => {
      for (const name of names) GESTURES[gesture](page, box(name))
    }
  const erase =
    (pen: 'blacken' | 'pencil', eraser: keyof typeof GESTURES): Filled['fill'] =>
    (page, box) => {
      mark(pen, 'maths', 'physics', 'history', 'computing')(page, box)
      GESTURES[eraser](page, box('computing'))
    }
  const three = ['maths', 'physics', 'history']
  const SHEETS: Filled[] = [
    {
      title: 'askew and grey',
      fill: mark('blacken', ...three),
      way: { degrees: 3, paper: 200 },
      expected: chosen(...three),
    },
    {
      title: 'upside down',
      fill: mark('blacken', ...three),
      way: { degrees: 180 },
      expected: chosen(...three),
    },
    {
      title: 'shrunk',
      fill: mark('pencil', ...three),
      way: { scale: 0.94, degrees: -2 },
      expected: chosen(...three),
    },
    { title: 'crosses', fill: mark('cross', ...three), expected: chosen(...three) },
    { title: 'half filled', fill: mark('half', ...three), expected: chosen(...three) },
    {
      title: 'erased with its outline',
      fill: erase('blacken', 'whiten'),
      expected: chosen(...three),
    },
    {
      title: 'badly covered',
      fill: erase('blacken', 'whitenBadly'),
      expected: { ...chosen(...three), computing: 'doubtful' },
    },
    {
      title: 'badly rubbed',
      fill: erase('pencil', 'rubBadly'),
      expected: { ...chosen(...three), computing: 'doubtful' },
      inBlackAndWhite: chosen(...three),
    },
    {
      title: 'one stained code',
      fill: (page, box) => {
        mark('blacken', ...three)(page, box)
        GESTURES.stain(page, box('top'))
      },
      expected: chosen(...three),
    },
    { title: 'nothing ticked', fill: () => undefined, expected: {} },
  ]

  test('reads what a hand did, whatever the copier did', async ({ assert }) => {
    const { pdf, zones, numbers } = await print(SHEETS.length)
    const pages = await drawPages(pdf)
    const copies = SHEETS.map(({ fill, way = {} }, index) => {
      const box = (name: string) => zones[index].find((zone) => zone.name === name)!
      fill(pages[index], box)
      if (index % 2 === 0) GESTURES.sign(pages[index], box('signature'))
      return copyPage(pages[index], way)
    })
    const known = new Map(numbers.map((number, index) => [number, zones[index]]))
    for (const isGrey of [true, false]) {
      const readings = await read(makeScan(copies, { isGrey }), known)
      assert.lengthOf(readings, SHEETS.length)
      for (const [index, { title, expected, inBlackAndWhite }] of SHEETS.entries()) {
        const reading = readings[index]
        const context = `${title}, ${isGrey ? 'grey' : 'black and white'}`
        assert.deepEqual(
          statesOf(reading),
          isGrey ? expected : (inBlackAndWhite ?? expected),
          context
        )
        assert.containsSubset(
          reading,
          { page: index + 1, number: numbers[index], isSigned: index % 2 === 0 },
          context
        )
      }
    }
  }).timeout(LONG_MS)

  test('says why a page has no answer', async ({ assert }) => {
    const { pdf, zones, numbers } = await print(3)
    const [stained, cut, stranger] = await drawPages(pdf)
    for (const zone of zones[0]) if (zone.kind === 'code') GESTURES.stain(stained, zone)
    for (const name of ['top-left', 'bottom-left'])
      GESTURES.whiten(
        cut,
        zones[1].find((zone) => zone.name === name)!
      )
    const readings = await read(
      makeScan([blankPage(), stained, cut, stranger]),
      new Map([[numbers[1], zones[1]]])
    )
    assert.deepEqual(readings, [
      { page: 1, status: 'blank' },
      { page: 2, status: 'unreadable', reason: 'code', number: null },
      { page: 3, status: 'unreadable', reason: 'marks', number: numbers[1] },
      { page: 4, status: 'unknown', number: numbers[2] },
    ])
  }).timeout(LONG_MS)

  test('accepts a page cut into strips, and no page for two sheets', async ({ assert }) => {
    const { pdf, zones, numbers } = await print(1)
    const pages = await drawPages(pdf)
    GESTURES.cross(
      pages[0],
      zones[0].find(({ name }) => name === 'maths')!
    )
    const known = new Map([[numbers[0], zones[0]]])
    const [reading] = await read(makeScan(pages, { strips: 8 }), known)
    assert.deepEqual(statesOf(reading), chosen('maths'))
    assert.deepEqual(await read(makeScan(pages, { size: [1191, 842] }), known), [
      { page: 1, status: 'unreadable', reason: 'size', number: null },
    ])
  }).timeout(LONG_MS)

  test('waits for those who use its answers', async ({ assert }) => {
    const pages = [blankPage(), blankPage(), blankPage()]
    const count = await withFile(makeScan(pages), async (file) => {
      let seen = 0
      for await (const { reading } of readScan(file, new Map(), { silenceMs: 1500 })) {
        seen = reading.page
        if (seen === 1) await setTimeout(2000)
      }
      return seen
    })
    assert.equal(count, pages.length)
  }).timeout(LONG_MS)

  test('keeps every zone apart on the fullest sheets', async ({ assert }) => {
    for (const isLarge of [false, true]) {
      const count = isLarge ? 9 : 14
      const options = Array.from({ length: count }, (_, index) => ({
        ...{ id: String(index), label: 'Un intitulé de réponse vraiment très long '.repeat(3) },
        isSeries: index >= (isLarge ? 5 : 10),
      }))
      const recipient = { name: 'Léa Martin', className: '2de B' }
      const sheet = { number: drawSheetNumber(), recipient, options, isLarge }
      const { zones } = await printSheets(FORM, [sheet], null)
      const [placed] = zones
      assert.lengthOf(placed, count + 7)
      for (const [index, one] of placed.entries())
        for (const other of placed.slice(index + 1))
          assert.isTrue(
            one.x + one.width < other.x ||
              other.x + other.width < one.x ||
              one.y + one.height < other.y ||
              other.y + other.height < one.y,
            `${one.name} and ${other.name}`
          )
      await assert.rejects(() =>
        printSheets(
          FORM,
          [{ ...sheet, options: [...options, { id: 'x', label: 'x' }, { id: 'y', label: 'y' }] }],
          null
        )
      )
    }
  }).timeout(LONG_MS)

  test('counts the lines of a page with the heading of the series', ({ assert }) => {
    const make = (electives: number, series: number) =>
      Array.from({ length: electives + series }, (_, index) => ({
        ...{ id: String(index), label: 'x', isSeries: index >= electives },
      }))
    assert.isTrue(holdsOnPage(make(16, 0), false))
    assert.isFalse(holdsOnPage(make(17, 0), false))
    assert.isTrue(holdsOnPage(make(12, 2), false))
    assert.isFalse(holdsOnPage(make(12, 3), false))
    assert.isFalse(holdsOnPage(make(8, 2), true))
  })

  test('never moves the boxes: sheets of before are still on paper', async ({ assert }) => {
    const places = async (isLarge: boolean) => {
      const { zones } = await print(1, {}, isLarge)
      return Object.fromEntries(zones[0].map(({ name, x, y, width }) => [name, [x, y, width]]))
    }
    const corners = {
      ...{ 'top-left': [10, 10, 6], 'top-right': [194, 10, 6] },
      ...{ 'bottom-left': [10, 281, 6], 'bottom-right': [194, 281, 6] },
      ...{ top: [169, 21, 18.75], bottom: [169, 259, 18.75] },
    }
    assert.deepEqual(await places(false), {
      ...corners,
      ...{ maths: [22, 84, 5], physics: [22, 96, 5], biology: [22, 108, 5] },
      ...{ economics: [112, 84, 5], computing: [112, 96, 5], history: [112, 108, 5] },
      signature: [22, 191, 90],
    })
    assert.deepEqual(await places(true), {
      ...corners,
      ...{ maths: [22, 84, 5], physics: [22, 96, 5], biology: [22, 108, 5] },
      ...{ economics: [22, 120, 5], computing: [22, 132, 5], history: [22, 144, 5] },
      signature: [22, 182, 90],
    })
  }).timeout(LONG_MS)

  test('never asks for a signature on an anonymous sheet', async ({ assert }) => {
    const sheet = {
      ...{ number: drawSheetNumber(), recipient: null },
      ...{ options: OPTIONS, isLarge: false },
    }
    const { zones } = await printSheets(FORM, [sheet], null)
    assert.notInclude(
      zones[0].map(({ kind }) => kind),
      'signature'
    )
  }).timeout(LONG_MS)

  test('refuses a whole file, and says what to change', async ({ assert }) => {
    const page = blankPage()
    const coarse = { width: 827, height: 1169, data: new Uint8Array(827 * 1169).fill(255) }
    assert.equal(await problemOf(Buffer.from('not a PDF')), 'broken')
    assert.equal(await problemOf(makeScan([coarse])), 'too_coarse')
    assert.equal(await problemOf(makeScan([page, page]), { mostPages: 1 }), 'too_many_pages')
    assert.match(String(await problemOf(makeScan([page]), { silenceMs: 1 })), /too long/)
    assert.equal(await problemOf(makeScan([page]), { mostBytes: 10 }), 'too_heavy')
  }).timeout(LONG_MS)
})
