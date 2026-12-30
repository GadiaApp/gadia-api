import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Absence from '#models/absence'
import AbsenceStatement from '#models/absence_statement'
import { openFamily, SECRET } from '#tests/helpers/absent_pupil'
import { MONDAY } from '#tests/helpers/days'
import { addGuardian } from '#tests/helpers/family'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { at, entry, finish, sending } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession } from '#tests/helpers/signed_in'

const NEXT = '2026-10-06'
const WHOLE = { startsOn: NEXT, startMinute: 0, endsOn: NEXT, endMinute: 1440 }

async function openSchool(client: Parameters<typeof openFamily>[0]) {
  const known = await openFamily(client)
  const { school, nina, teacher, maths } = known
  const announce = (values: object, browser = school.browser, id = nina.id) =>
    codeOf(browser, 'POST', `/api/pupils/${id}/statements`, { ...WHOLE, ...values })
  const history = () => dataOf(school.browser, 'GET', `/api/pupils/${nina.id}/attendance`)
  const inMaths = () =>
    pick(known.read(teacher, maths.id), ({ pupils }) =>
      pupils.find(({ id }: any) => id === nina.id)
    )
  const english = await known.lessonOf(known.courses.english.id)
  const moveTo = async (hour: string) => {
    at(hour)
    await renewSession(client, school.browser, school.person.id)
  }
  const missEnglish = async () => {
    await moveTo('09:05')
    await finish(school.browser, english.id, sending([entry(nina.id, 'absent')]))
  }
  return { ...known, announce, history, inMaths, english, moveTo, missEnglish }
}

test.group('School life | what a family says on the telephone', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('announces an absence for the family, who sees it without who wrote it', async ({
    client,
    assert,
  }) => {
    const { announce, history, mother, childOf, hidden } = await openSchool(client)
    assert.isNull(await announce({ reasonId: hidden.id, text: SECRET }))
    const child = await childOf(mother)
    assert.deepEqual(child.announced, [WHOLE])
    assert.deepEqual(child.statements, [])
    assert.notInclude(JSON.stringify(child), SECRET)
    const { statements } = await history()
    assert.deepInclude(statements[0], { text: SECRET, isFromSchool: true, reason: 'Interne' })
  })

  test('is taken back by any colleague, but never what a parent wrote', async ({
    client,
    assert,
  }) => {
    const { announce, say, mother, browser, history, ownOf } = await openSchool(client)
    await announce({ text: SECRET })
    const { statements } = await history()
    const [own] = statements
    assert.isNull(await codeOf(browser, 'DELETE', `/api/absence-statements/${own.id}`))
    assert.isNull(await say(mother))
    const { id } = await ownOf(mother)
    const url = `/api/absence-statements/${id}`
    assert.equal(await codeOf(browser, 'DELETE', url), 'E_STATEMENT_NOT_FOUND')
  })

  test('needs no reason, and then explains nothing', async ({ client, assert }) => {
    const { announce, mother, childOf } = await openSchool(client)
    assert.isNull(await announce({ startsOn: MONDAY, endsOn: MONDAY }))
    const { absences } = await childOf(mother)
    assert.equal(absences[0].state, 'none')
    assert.isNull(await announce({ startsOn: MONDAY, endsOn: MONDAY, text: 'Malade' }))
    const later = await childOf(mother)
    assert.equal(later.absences[0].state, 'justified')
  })

  test('is closed to the teachers, and to those of the family', async ({ client, assert }) => {
    const { announce, teacher, school, nina, mother } = await openSchool(client)
    for (const other of [teacher, mother])
      assert.equal(await announce({ text: 'Malade' }, other), 'E_RIGHT_MISSING')
    await addGuardian(school.person, nina)
    assert.equal(await announce({ text: 'Malade' }), 'E_OWN_FAMILY')
    assert.lengthOf(await AbsenceStatement.all(), 0)
  })

  test('tells the teacher the hour of an arrival during the lesson, and nothing else', async ({
    client,
    assert,
  }) => {
    const { announce, inMaths } = await openSchool(client)
    const today = { startsOn: MONDAY, endsOn: MONDAY, text: SECRET }
    await announce({ ...today, endMinute: 500 })
    const seen = await inMaths()
    assert.deepInclude(seen, { isAnnounced: true, arrivesAt: 500, leavesAt: null })
    assert.notInclude(JSON.stringify(seen), SECRET)
    await announce({ ...today, startMinute: 520 })
    assert.deepInclude(await inMaths(), { arrivesAt: 500, leavesAt: 520 })
  })

  test('ticks the box of the teacher beforehand', async ({ client, assert }) => {
    const { announce, inMaths, lea, teacher, read, maths } = await openSchool(client)
    const expected = () => pick(inMaths(), (one) => one.expected)
    assert.isNull(await expected())
    const today = { startsOn: MONDAY, endsOn: MONDAY }
    await announce({ ...today, startMinute: 520 })
    assert.isNull(await expected())
    await announce({ ...today, endMinute: 500 })
    assert.deepEqual(await expected(), { state: 'late', lateMinutes: 20, exit: null })
    await announce(today)
    assert.deepEqual(await expected(), { state: 'absent', lateMinutes: null, exit: null })
    const { pupils } = await read(teacher, maths.id)
    assert.isNull(pupils.find(({ id }: any) => id === lea.id).expected)
  })

  test('does not tick absent somebody who came all the same', async ({ client, assert }) => {
    const { announce, teacher, maths, nina, english, read, school, moveTo } =
      await openSchool(client)
    await announce({ startsOn: MONDAY, endsOn: MONDAY })
    const inEnglish = () =>
      pick(read(school.browser, english.id), ({ pupils }) =>
        pupils.find(({ id }: any) => id === nina.id)
      )
    assert.equal(await pick(inEnglish(), (one) => one.expected.state), 'absent')
    await finish(teacher, maths.id, sending([entry(nina.id, 'present', { seen: 1 })]))
    await moveTo('09:05')
    assert.isNull(await pick(inEnglish(), (one) => one.expected))
  })
})

test.group('School life | the end of an absence', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('becomes a delay when the pupil came during the first lesson', async ({
    client,
    assert,
  }) => {
    const { decide, inMaths, history, moveTo } = await openSchool(client)
    await moveTo('08:30')
    assert.isNull(await decide({ until: 492 }))
    assert.deepInclude(await pick(inMaths(), ({ attendance }) => attendance), {
      state: 'late',
      lateMinutes: 12,
    })
    const { absences, lates } = await history()
    assert.lengthOf(absences, 0)
    assert.equal(lates[0].minutes, 12)
  })

  test('is cut at the arrival, with the lessons that follow', async ({ client, assert }) => {
    const { decide, missEnglish, absence, history, moveTo } = await openSchool(client)
    await missEnglish()
    await moveTo('09:40')
    assert.isNull(await decide({ until: 550, schoolState: 'open', comment: 'Vu au bureau' }))
    await absence.refresh()
    assert.deepInclude(absence.$attributes, { startMinute: 480, endMinute: 535, isOver: true })
    assert.equal(absence.comment, 'Vu au bureau')
    const { lates } = await history()
    assert.equal(lates[0].minutes, 10)
  })

  test('is announced to the next teachers when it is still to come', async ({ client, assert }) => {
    const { decide, absence, school, english, read, childOf, mother, moveTo } =
      await openSchool(client)
    assert.isNull(await decide({ until: 1440 }))
    assert.isNull(await decide({ until: 560 }))
    assert.lengthOf(await AbsenceStatement.all(), 1)
    await absence.refresh()
    assert.equal(absence.endMinute, 535)
    const { absences } = await childOf(mother)
    assert.equal(absences[0].state, 'none')
    await moveTo('09:05')
    const { pupils } = await read(school.browser, english.id)
    const nina = pupils.find(({ id }: any) => id === absence.pupilId)
    assert.deepInclude(nina, { isAnnounced: true, arrivesAt: 560, attendance: null })
  })

  test('changes no roll call for a pupil who came back between two lessons', async ({
    client,
    assert,
  }) => {
    const { decide, absence, moveTo } = await openSchool(client)
    await decide({ until: 1440 })
    await moveTo('08:59')
    assert.isNull(await decide({ until: 537 }))
    const [said] = await AbsenceStatement.all()
    assert.equal(said.endMinute, 537)
    await absence.refresh()
    assert.equal(absence.endMinute, 535)
  })

  test('is refused before its beginning, for several, or once the day is over', async ({
    client,
    assert,
  }) => {
    const { decide, absence, school } = await openSchool(client)
    assert.equal(await decide({ until: 480 }), 'E_ARRIVAL_INVALID')
    const other = await Absence.create({
      ...{ pupilId: absence.pupilId, heldOn: NEXT, startMinute: 480, endMinute: 535 },
      ...{ isOver: false, isToReview: false, familyState: 'none', schoolState: 'open', version: 1 },
    })
    const absences = [absence, other].map(({ id, version }) => ({ id, version }))
    const body = { absences, until: 500 }
    assert.equal(
      await codeOf(school.browser, 'POST', '/api/absences/decisions', body),
      'VALIDATION_ERROR'
    )
    at('08:10', NEXT)
    await renewSession(client, school.browser, school.person.id)
    assert.equal(await decide({ until: 600 }), 'E_ARRIVAL_INVALID')
  })
})
