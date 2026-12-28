import { test } from '@japa/runner'
import type { AbsencePeriod } from '#services/absences/periods'
import { reconcile, type Decision, type KnownAbsence } from '#services/absences/reconcile'

const NOTHING: Decision = {
  reasonId: null,
  familyState: 'none',
  schoolState: 'open',
  comment: null,
  familyMessage: null,
  askedAt: null,
}
const ILL: Decision = { ...NOTHING, reasonId: 'ill', schoolState: 'accepted' }
const STRIKE: Decision = { ...NOTHING, reasonId: 'strike', schoolState: 'accepted' }

const periodOf = (startMinute: number, endMinute: number, isOver = true): AbsencePeriod => ({
  startMinute,
  endMinute,
  isOver,
  missed: [],
  toCheck: [],
})

const rowOf = (
  id: string,
  startMinute: number,
  endMinute: number,
  decision = NOTHING,
  values: Partial<KnownAbsence> = {}
): KnownAbsence => ({
  id,
  startMinute,
  endMinute,
  isOver: true,
  isToReview: false,
  isVoided: false,
  isWarned: false,
  decision,
  ...values,
})

/** What is in the table afterwards */
function apply(rows: KnownAbsence[], periods: AbsencePeriod[]) {
  const { created, updated, removed } = reconcile(rows, periods)
  const changed = new Map(updated.map((row) => [row.id, row]))
  return [
    ...rows.filter(({ id }) => !removed.includes(id)).map((row) => changed.get(row.id) ?? row),
    ...created.map((row, index) => ({ ...row, id: `new${index}` })),
  ]
}

const describe = (rows: KnownAbsence[]) =>
  rows
    .toSorted((one, other) => one.startMinute - other.startMinute)
    .map(({ id, startMinute, endMinute, decision, isToReview, isVoided }) =>
      [
        `${id} ${startMinute}-${endMinute}`,
        decision.reasonId,
        isToReview && 'review',
        isVoided && 'voided',
      ]
        .filter(Boolean)
        .join(' ')
    )

test.group('Absence reconciliation', () => {
  test('creates, extends and removes what nobody has handled', ({ assert }) => {
    assert.deepEqual(describe(apply([], [periodOf(8, 9)])), ['new0 8-9'])
    assert.deepEqual(describe(apply([rowOf('a', 8, 9)], [periodOf(8, 10)])), ['a 8-10'])
    assert.deepEqual(describe(apply([rowOf('a', 8, 9)], [])), [])
  })

  test('keeps the decision when the absence goes on', ({ assert }) => {
    assert.deepEqual(describe(apply([rowOf('a', 8, 9, ILL)], [periodOf(8, 12)])), ['a 8-12 ill'])
    assert.deepEqual(describe(apply([rowOf('a', 10, 11, ILL)], [periodOf(8, 11)])), ['a 8-11 ill'])
  })

  test('gives the decision to both parts of a cut absence, to look at again', ({ assert }) => {
    const rows = apply([rowOf('a', 8, 12, ILL)], [periodOf(8, 9), periodOf(11, 12)])
    assert.deepEqual(describe(rows), ['a 8-9 ill review', 'new0 11-12 ill review'])
  })

  test('joins two absences, and only doubts when they do not agree', ({ assert }) => {
    const join = (one: Decision, other: Decision) =>
      describe(apply([rowOf('a', 8, 9, one), rowOf('b', 11, 12, other)], [periodOf(8, 12)]))
    assert.deepEqual(join(NOTHING, NOTHING), ['a 8-12'])
    assert.deepEqual(join(NOTHING, ILL), ['b 8-12 ill'])
    assert.deepEqual(join(ILL, ILL), ['a 8-12 ill', 'b 11-12 ill voided'])
    assert.deepEqual(join(ILL, STRIKE), ['a 8-12 ill review', 'b 11-12 strike voided'])
  })

  test('voids a handled absence when the pupil was there, and brings it back', ({ assert }) => {
    const voided = apply([rowOf('a', 8, 9, ILL)], [])
    assert.deepEqual(describe(voided), ['a 8-9 ill voided'])
    assert.deepEqual(describe(apply(voided, [periodOf(8, 10)])), ['a 8-10 ill review'])
  })

  test('changes nothing the second time', ({ assert }) => {
    const row = rowOf('a', 8, 9, ILL)
    assert.deepEqual(reconcile([row], [periodOf(8, 9)]), { created: [], updated: [], removed: [] })
  })

  test('never loses a decision, whatever comes', ({ assert }) => {
    const any = (count: number) => Math.floor(Math.random() * count)
    const drawPeriods = () => {
      const periods: AbsencePeriod[] = []
      for (let start = any(3); start < 12; start += 1 + any(4)) {
        const end = start + 1 + any(3)
        periods.push(periodOf(start, end, any(2) === 0))
        start = end
      }
      return periods
    }
    for (let turn = 0; turn < 3000; turn++) {
      let rows: KnownAbsence[] = []
      const decided = new Set<string>()
      for (let step = 0; step < 6; step++) {
        const periods = drawPeriods()
        rows = apply(rows, periods).map((row) =>
          row.id.startsWith('new') ? { ...row, id: `${step}-${row.id}` } : row
        )
        const live = rows
          .filter(({ isVoided }) => !isVoided)
          .toSorted((one, other) => one.startMinute - other.startMinute)
        const hours = (one: AbsencePeriod | KnownAbsence) => [
          one.startMinute,
          one.endMinute,
          one.isOver,
        ]
        assert.deepEqual(live.map(hours), periods.map(hours))
        const again = reconcile(rows, periods)
        assert.deepEqual(again, { created: [], updated: [], removed: [] })
        for (const id of decided) assert.isTrue(rows.some((row) => row.id === id))
        rows = rows.map((row) => {
          if (row.isVoided || any(3) > 0) return row
          decided.add(row.id)
          return { ...row, decision: any(2) ? ILL : STRIKE, isToReview: false }
        })
      }
    }
  })

  test('keep a warned absence that a roll call takes back', ({ assert }) => {
    const warned = rowOf('a', 480, 540, NOTHING, { isWarned: true })
    const { removed, updated } = reconcile([warned], [])
    assert.deepEqual(removed, [])
    assert.isTrue(updated[0].isVoided)
  })
})
