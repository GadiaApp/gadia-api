import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import {
  covers,
  familyStateOf,
  type Justifiable,
  type Said,
  touches,
} from '#services/absences/statements'

const NOON = DateTime.fromISO('2027-03-09T12:00:00Z')

const said = (values: Partial<Said> = {}): Said => ({
  startsOn: '2027-03-09',
  startMinute: 480,
  endsOn: '2027-03-09',
  endMinute: 720,
  answeredAt: NOON,
  ...values,
})

const absence = (values: Partial<Justifiable> = {}): Justifiable => ({
  heldOn: '2027-03-09',
  startMinute: 540,
  endMinute: 600,
  familyState: 'none',
  askedAt: null,
  ...values,
})

test.group('Absence statements', () => {
  test('justify an absence only when they cover all of it', ({ assert }) => {
    assert.equal(familyStateOf(absence(), []), 'none')
    assert.equal(familyStateOf(absence(), [said()]), 'justified')
    assert.equal(familyStateOf(absence({ endMinute: 720 }), [said()]), 'justified')
    assert.equal(familyStateOf(absence({ endMinute: 721 }), [said()]), 'none')
    assert.equal(familyStateOf(absence({ startMinute: 479 }), [said()]), 'none')
    assert.isTrue(touches(said(), absence({ endMinute: 800 })))
    assert.isFalse(touches(said(), absence({ startMinute: 720, endMinute: 800 })))
  })

  test('answer a question only when they come after it', ({ assert }) => {
    const asked = absence({ familyState: 'asked', askedAt: NOON.plus({ hours: 1 }) })
    assert.equal(familyStateOf(asked, [said()]), 'asked')
    const later = said({ answeredAt: NOON.plus({ hours: 2 }) })
    assert.equal(familyStateOf(asked, [said(), later]), 'justified')
  })

  test('agree with a count of every minute, on drawn periods', ({ assert }) => {
    const draw = (most: number) => Math.floor(Math.random() * most)
    const dayOf = (index: number) => `2027-03-0${index + 1}`
    for (let turn = 0; turn < 3000; turn++) {
      const [from, length] = [draw(4 * 1440 - 2), 1 + draw(3000)]
      const until = Math.min(from + length, 4 * 1440 - 1)
      const period = {
        startsOn: dayOf(Math.floor(from / 1440)),
        startMinute: from % 1440,
        endsOn: dayOf(Math.floor(until / 1440)),
        endMinute: until % 1440,
      }
      const day = draw(4)
      const startMinute = draw(1400)
      const endMinute = startMinute + 1 + draw(1440 - startMinute)
      const hours = { heldOn: dayOf(day), startMinute, endMinute }
      const [start, end] = [day * 1440 + startMinute, day * 1440 + endMinute]
      assert.equal(covers(period, hours), from <= start && end <= until)
      assert.equal(touches(period, hours), start < until && from < end)
    }
  })
})
