import { test } from '@japa/runner'
import { periodsOf, type LessonOfPupil, type Mark } from '#services/absences/periods'

const FIRST_MINUTE = 480
const LENGTH = 55

/** One letter for each lesson of the day: a for absent, p for there, ? for not called */
const dayOf = (letters: string): LessonOfPupil[] =>
  [...letters].map((letter, index) => ({
    id: String(index),
    startMinute: FIRST_MINUTE + index * 60,
    endMinute: FIRST_MINUTE + index * 60 + LENGTH,
    mark: ({ 'a': 'absent', 'p': 'there', '?': 'unknown' } as Record<string, Mark>)[letter],
  }))

const describe = (letters: string) =>
  periodsOf(dayOf(letters)).map(({ missed, toCheck, isOver }) =>
    [missed.join(''), toCheck.join(''), isOver ? 'over' : 'open'].join('/')
  )

test.group('Absence periods', () => {
  test('group the lessons missed one after the other', ({ assert }) => {
    assert.deepEqual(describe('paap'), ['12//over'])
    assert.deepEqual(describe('apaa'), ['0//over', '23//open'])
    assert.deepEqual(describe('pp'), [])
    assert.deepEqual(describe(''), [])
  })

  test('are not cut by a lesson without a roll call', ({ assert }) => {
    assert.deepEqual(describe('a?ap'), ['02/1/over'])
    assert.deepEqual(describe('?a?p'), ['1/2/over'])
    assert.deepEqual(describe('a?'), ['0/1/open'])
  })

  test('last from the first missed lesson to the last one', ({ assert }) => {
    const [period] = periodsOf(dayOf('pa?ap'))
    assert.deepInclude(period, {
      startMinute: FIRST_MINUTE + 60,
      endMinute: FIRST_MINUTE + 180 + LENGTH,
    })
  })

  test('do not depend on the order of the roll calls', ({ assert }) => {
    const day = dayOf('a?apaa')
    assert.deepEqual(periodsOf(day.toReversed()), periodsOf(day))
  })

  test('count a pupil seen in one of two lessons at the same hour', ({ assert }) => {
    const [first, second] = dayOf('ap')
    const together = [first, { ...second, startMinute: first.startMinute, endMinute: 535 }]
    assert.deepEqual(periodsOf(together), [])
    assert.deepEqual(periodsOf(together.toReversed()), [])
  })

  test('give the same thing as a plain search in the text of the day', ({ assert }) => {
    for (let turn = 0; turn < 5000; turn++) {
      const length = Math.floor(Math.random() * 10)
      const letters = Array.from({ length }, () => 'ap?'[Math.floor(Math.random() * 3)]).join('')
      const expected = [...letters.matchAll(/a[a?]*/g)].map(({ 0: text, index }) => {
        const end = index + text.length
        const placesOf = (letter: string) =>
          [...text].flatMap((one, place) => (one === letter ? [index + place] : [])).join('')
        return [placesOf('a'), placesOf('?'), end < length ? 'over' : 'open'].join('/')
      })
      assert.deepEqual(describe(letters), expected, letters)
    }
  })
})
