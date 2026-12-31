import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { shapeOf } from '#services/pupil_record/measure_rules'
import { namesAnother } from '#services/pupil_record/names_check'
import { usualMoment } from '#services/pupil_record/publication'

const ZONE = 'Europe/Paris'
const at = (text: string) => DateTime.fromISO(text, { zone: ZONE })
const shownAt = (text: string, minute: number | null = 1080) =>
  usualMoment(minute, ZONE, at(text)).setZone(ZONE).toFormat("yyyy-MM-dd'T'HH:mm")

test.group('Pupil record | when a family reads', () => {
  test('waits for the hour of the school, then for a working morning', ({ assert }) => {
    assert.equal(shownAt('2026-10-05T09:00'), '2026-10-05T18:00')
    assert.equal(shownAt('2026-10-05T03:00'), '2026-10-05T18:00')
    assert.equal(shownAt('2026-10-05T18:00'), '2026-10-05T18:00')
    assert.equal(shownAt('2026-10-05T19:30'), '2026-10-05T19:30')
    assert.equal(shownAt('2026-10-05T21:00'), '2026-10-06T07:00')
    assert.equal(shownAt('2026-10-09T21:00'), '2026-10-12T07:00')
    assert.equal(shownAt('2026-10-10T10:00'), '2026-10-12T07:00')
    assert.equal(shownAt('2026-10-05T09:00', null), '2026-10-05T09:00')
    assert.equal(shownAt('2026-10-24T21:00'), '2026-10-26T07:00')
  })
})

test.group('Pupil record | names in a text', () => {
  const person = (
    id: string,
    firstName: string,
    lastName: string,
    usageName: string | null = null
  ) => ({
    ...{ id, firstName, lastName, usageName },
  })
  const people = [
    person('nina', 'Nina', 'Roussel'),
    person('lea', 'Léa-Rose', 'Le Goff', 'Martin'),
    person('tom', 'Tom', 'Roussel'),
  ]
  const isTold = (text: string) => namesAnother(text, 'nina', people)

  test('finds the others, whatever the accents and the case', ({ assert }) => {
    for (const text of [
      'A poussé Léa-Rose',
      'a poussé LEA ROSE',
      'Dispute avec le goff.',
      'martin !',
    ])
      assert.isTrue(isTold(text), text)
  })

  test('finds one part of a compound name, however it is written', ({ assert }) => {
    const [claire, loeuf] = [
      { id: 'claire', firstName: 'Marie-Claire', lastName: 'De Dupont Leroy', usageName: null },
      { id: 'loeuf', firstName: 'Jo', lastName: 'Lœuf', usageName: null },
    ]
    const known = [...people, claire, loeuf]
    for (const text of ['A frappé Marie', 'A insulté Dupont', 'A poussé Loeuf'])
      assert.isTrue(namesAnother(text, 'nina', known), text)
    assert.isFalse(namesAnother('Une bagarre de couloir', 'nina', known))
  })

  test('leaves the pupil, what they share, and a part of a word', ({ assert }) => {
    for (const text of ['Nina Roussel a crié', 'Une tomate a été lancée', 'Le ballon', 'Martine'])
      assert.isFalse(isTold(text), text)
    assert.isTrue(isTold('Tom a crié'))
  })
})

test.group('Pupil record | what goes with a measure', () => {
  const REASON = { reason: 'Motif' }
  const refuses = (values: object) => () => shapeOf({ ...REASON, ...values } as any)

  test('limits a temporary exclusion to eight days, without the Sundays', ({ assert }) => {
    const exclusion = { type: 'school_exclusion', startsOn: '2026-10-05' }
    assert.doesNotThrow(refuses({ ...exclusion, endsOn: '2026-10-13' }))
    for (const endsOn of ['2026-10-14', '2026-10-04', null])
      assert.throws(refuses({ ...exclusion, endsOn }), /missing/)
  })

  test('keeps the hours of a detention only, and in order', ({ assert }) => {
    const hours = { startsOn: '2026-10-07', startMinute: 780, endMinute: 840 }
    const detention = shapeOf({
      ...REASON,
      ...hours,
      type: 'detention',
      suspendedUntil: '2027-01-01',
    })
    assert.deepInclude(detention, { ...hours, endsOn: '2026-10-07', suspendedUntil: null })
    const warning = shapeOf({ ...REASON, ...hours, type: 'warning' })
    assert.deepInclude(warning, { startsOn: null, startMinute: null, endMinute: null })
    assert.throws(refuses({ ...hours, type: 'detention', endMinute: 780 }), /missing/)
    assert.throws(refuses({ ...hours, type: 'detention', endMinute: null }), /missing/)
    assert.throws(refuses({ ...hours, type: 'detention', startsOn: null }), /missing/)
  })
})
