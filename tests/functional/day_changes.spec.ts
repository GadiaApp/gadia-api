import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Level from '#models/level'
import Occurrence from '#models/occurrence'
import SecurityEvent from '#models/security_event'
import TeacherAbsence from '#models/teacher_absence'
import { signInStaff } from '#tests/helpers/family'
import { createRoom, goTo, MONDAY, publishDay } from '#tests/helpers/days'
import { listAccesses } from '#tests/helpers/logs'
import { lendRights } from '#tests/helpers/loans'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const WEEK = `from=${MONDAY}&to=2026-10-11`

const namesOf = (rows: any[]) => rows.map(({ firstName }) => firstName)

test.group('Day | decisions', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('list the lessons of an absent teacher, then what was decided', async ({
    client,
    assert,
  }) => {
    const day = await publishDay(client)
    const before = await day.readDay()
    assert.deepEqual([before.pending, before.settled, before.absences], [[], [], []])
    await day.declare(day.martin.id, { reason: 'Hospital' })
    const waiting = await day.readDay()
    assert.notInclude(JSON.stringify(waiting), 'Hospital')
    assert.lengthOf(waiting.pending, 1)
    assert.containsSubset(waiting.pending[0], {
      date: MONDAY,
      startMinute: 480,
      pupilCount: 2,
      absentTeacherIds: [day.martin.id],
    })
    const lesson = await day.lessonOf(day.courses.maths.id)
    assert.isNull(await day.act('PUT', lesson, 'cancellation'))
    const after = await day.readDay()
    assert.isEmpty(after.pending)
    assert.containsSubset(after.settled[0], {
      isCancelled: true,
      changedBy: { id: day.school.person.id },
    })
    assert.equal(await day.act('PUT', lesson, 'cancellation'), 'E_LESSON_CANCELLED')
    assert.isNull(await day.act('POST', lesson, 'restore'))
    const again = await day.readDay()
    assert.lengthOf(again.pending, 1)
  })

  test('list the free teachers, those of the class first known as such', async ({
    client,
    assert,
  }) => {
    const day = await publishDay(client)
    await day.declare(day.martin.id)
    const lesson = await day.lessonOf(day.courses.maths.id)
    const url = `/api/occurrences/${lesson.id}/substitutes`
    const { teachers } = await dataOf(day.school.browser, 'GET', url)
    assert.sameMembers(namesOf(teachers), ['Zoé', 'Inès'])
    assert.containsSubset(
      teachers.find(({ id }: any) => id === day.zoe.id),
      { subjectsWithPupils: ['Anglais'], teachesSubject: false, dayMinutes: 60 }
    )
    await day.declare(day.zoe.id, { endMinute: 500 })
    const { teachers: left } = await dataOf(day.school.browser, 'GET', url)
    assert.deepEqual(namesOf(left), ['Inès'])
  })

  test('give the lesson to a substitute, who sees the pupils on that day only', async ({
    client,
    assert,
  }) => {
    const day = await publishDay(client)
    const { ali, ines, lea, martin, classB, courses } = day
    await day.declare(martin.id)
    const lesson = await day.lessonOf(courses.maths.id)
    const choose = (teacherId: string) =>
      day.act('PUT', lesson, 'substitute', { teacherId, absentId: martin.id })
    assert.equal(await choose(ali.id), 'E_LESSON_CLASH')
    assert.equal(await choose(lea.id), 'E_TEACHER_REFUSED')
    await courses.spanish.related('groups').detach([classB.id])
    assert.isNull(await choose(ines.id))
    const stored = await Occurrence.query()
      .where('id', lesson.id)
      .preload('teachers')
      .preload('replacedTeachers')
      .firstOrFail()
    assert.deepEqual(
      [stored.teachers.map(({ id }) => id), stored.replacedTeachers.map(({ id }) => id)],
      [[ines.id], [martin.id]]
    )
    const event = await SecurityEvent.findByOrFail('kind', 'substitute_named')
    assert.equal(event.personId, ines.id)

    const reads = async () => {
      const browser = await signInAs(client, ines.id)
      const groups = JSON.stringify(await dataOf(browser, 'GET', '/api/groups'))
      const code = await codeOf(browser, 'GET', `/api/pupils/${lea.id}`)
      return [groups.includes(classB.id), code]
    }
    assert.deepEqual(await reads(), [false, 'E_PUPIL_NOT_FOUND'])
    goTo('2026-10-04T10:00:00Z')
    assert.deepEqual(await reads(), [false, 'E_PUPIL_NOT_FOUND'])
    goTo('2026-10-05T07:30:00Z')
    assert.deepEqual(await reads(), [true, null])
    goTo('2026-10-06T07:30:00Z')
    assert.deepEqual(await reads(), [false, 'E_PUPIL_NOT_FOUND'])
  })

  test('move a lesson, exchange two of them, and change a room', async ({ client, assert }) => {
    const day = await publishDay(client)
    const { courses, school } = day
    const maths = await day.lessonOf(courses.maths.id)
    const english = await day.lessonOf(courses.english.id)
    const url = `/api/occurrences/${maths.id}`
    const range = `from=${MONDAY}&to=2026-10-06`
    const { places, exchanges } = await dataOf(school.browser, 'GET', `${url}/places?${range}`)
    const free = places.map((place: any) => `${place.day} ${place.startMinute}`)
    assert.notInclude(free, `${MONDAY} 540`)
    assert.notInclude(free, `${MONDAY} 610`)
    assert.include(free, `${MONDAY} 670`)
    assert.include(free, '2026-10-06 480')
    assert.deepEqual(
      exchanges.map(({ id }: any) => id),
      [english.id]
    )
    const move = (startMinute: number) =>
      day.act('PUT', maths, 'place', { day: MONDAY, startMinute })
    assert.equal(await move(540), 'E_LESSON_CLASH')
    assert.equal(await move(500), 'E_INVALID_PLACE')
    assert.isNull(await move(670))
    const { settled } = await day.readDay()
    assert.containsSubset(settled[0], { startMinute: 670, planned: { startMinute: 480 } })

    assert.isNull(await day.act('POST', maths, 'restore'))
    const other = { id: english.id, version: english.version }
    assert.isNull(await day.act('POST', maths, 'exchange', { other }))
    const swapped = await Occurrence.query().whereIn('id', [maths.id, english.id])
    assert.sameDeepMembers(
      swapped.map(({ id, startMinute, isMoved }) => [id, startMinute, isMoved]),
      [
        [maths.id, 540, true],
        [english.id, 480, true],
      ]
    )

    const room = await createRoom('B204')
    const sport = await day.lessonOf(courses.sport.id)
    assert.isNull(await day.act('PUT', sport, 'rooms', { roomIds: [room.id] }))
    const taken = await day.act('PUT', english, 'rooms', { roomIds: [room.id] })
    assert.equal(taken, 'E_LESSON_CLASH')
    const { rooms } = await dataOf(school.browser, 'GET', `/api/occurrences/${english.id}/rooms`)
    assert.isEmpty(rooms)
  })

  test('say why a lesson cannot go to an hour', async ({ client, assert }) => {
    const day = await publishDay(client)
    const { martin, school } = day
    const maths = await day.lessonOf(day.courses.maths.id)
    await day.declare(martin.id, { startMinute: 670, endMinute: 1020 })
    const read = async (id: string) => {
      const url = `/api/occurrences/${id}/places?from=${MONDAY}&to=${MONDAY}`
      const { places, blocked } = await dataOf(school.browser, 'GET', url)
      const starts = places.map(({ startMinute }: any) => startMinute)
      return {
        starts,
        blocked: new Map(blocked.map((one: any) => [one.startMinute, one.clashes])),
      }
    }
    const { starts, blocked } = await read(maths.id)
    assert.deepEqual(blocked.get(540), ['pupils_busy'])
    assert.deepEqual(blocked.get(670), ['teacher_away'])
    assert.isFalse(blocked.has(480))
    assert.isEmpty(starts.filter((start: number) => blocked.has(start)))
    const sport = await day.lessonOf(day.courses.sport.id)
    const others = await read(sport.id)
    assert.isTrue(others.blocked.has(610))
  })

  test('undo an exchange from any of its two lessons', async ({ client, assert }) => {
    const day = await publishDay(client)
    const { courses, martin, ines } = day
    const maths = await day.lessonOf(courses.maths.id)
    const english = await day.lessonOf(courses.english.id)
    const stored = async () => {
      const rows = await Occurrence.query().whereIn('id', [maths.id, english.id])
      return rows
        .toSorted((one, other) => one.plannedStartMinute - other.plannedStartMinute)
        .map(({ startMinute, isMoved }) => [startMinute, isMoved])
    }
    const exchange = () =>
      day.act('POST', maths, 'exchange', { other: { id: english.id, version: english.version } })
    const normal = [
      [480, false],
      [540, false],
    ]
    await day.declare(martin.id, { startMinute: 480, endMinute: 540 })
    assert.isNull(await exchange())
    assert.isNull(await day.act('POST', maths, 'restore'))
    assert.deepEqual(await stored(), normal)

    await english.refresh()
    assert.isNull(await exchange())
    assert.isNull(await day.act('POST', english, 'restore'))
    assert.deepEqual(await stored(), normal)

    await english.refresh()
    assert.isNull(await exchange())
    await courses.spanish.related('groups').detach([day.classB.id])
    const substitute = { teacherId: ines.id, absentId: day.zoe.id }
    assert.isNull(await day.act('PUT', english, 'substitute', substitute))
    assert.isNull(await day.act('POST', maths, 'restore'))
    assert.deepEqual(await stored(), normal)
    const kept = await Occurrence.query().where('id', english.id).preload('teachers').firstOrFail()
    assert.deepEqual(namesOf(kept.teachers), ['Inès'])
  })

  test('leave a lesson that took the place for another reason', async ({ client, assert }) => {
    const day = await publishDay(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    const english = await day.lessonOf(day.courses.english.id)
    const move = (lesson: Occurrence, startMinute: number) =>
      day.act('PUT', lesson, 'place', { day: MONDAY, startMinute })
    assert.isNull(await move(maths, 670))
    assert.isNull(await move(english, 480))
    assert.equal(await day.act('POST', maths, 'restore'), 'E_LESSON_CLASH')
    await english.refresh()
    assert.equal(english.startMinute, 480)
  })

  test('refuse what somebody else has changed, or what has begun', async ({ client, assert }) => {
    const day = await publishDay(client)
    const lesson = await day.lessonOf(day.courses.maths.id)
    const old = { version: lesson.version }
    assert.isNull(await day.act('PUT', lesson, 'cancellation'))
    assert.equal(await day.act('POST', lesson, 'restore', old), 'E_CHANGED_MEANWHILE')
    goTo('2026-10-05T09:30:00Z')
    const { browser: later } = await signInStaff(client, 'school_life')
    const { browser: manager } = await signInStaff(client, 'management')
    assert.equal(await day.act('POST', lesson, 'restore', {}, later), 'E_LESSON_BEGUN')
    assert.isNull(await day.act('POST', lesson, 'restore', {}, manager))
  })
})

test.group('Day | evening', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('shows a change to the families the next working morning', async ({ client, assert }) => {
    const day = await publishDay(client)
    const lesson = await day.lessonOf(day.courses.maths.id)
    goTo('2026-10-02T20:30:00Z')
    const { browser: staff } = await signInStaff(client, 'school_life')
    const family = await signInAs(client, day.lea.id)
    const path = `/api/pupils/${day.lea.id}/schedule?${WEEK}`
    const mathsFor = async (browser: typeof staff) => {
      const { lessons } = await dataOf(browser, 'GET', path)
      const found = lessons.filter(({ subject }: any) => subject.name === 'Mathématiques')
      return found.map(({ startMinute, isCancelled }: any) => [startMinute, isCancelled])
    }
    const place = { day: MONDAY, startMinute: 670 }
    assert.isNull(await day.act('PUT', lesson, 'place', place, staff))
    assert.deepEqual(await mathsFor(staff), [[670, false]])
    assert.deepEqual(await mathsFor(family), [[480, false]])
    assert.isNull(await day.act('PUT', lesson, 'cancellation', {}, staff))
    assert.deepEqual(await mathsFor(family), [[480, false]])
    const { schedules } = await dataOf(family, 'GET', '/api/schedules/changes')
    assert.isEmpty(schedules[0].lessons)

    goTo('2026-10-05T07:01:00Z')
    const morning = await signInAs(client, day.lea.id)
    assert.deepEqual(await mathsFor(morning), [[670, true]])
    const { schedules: known } = await dataOf(morning, 'GET', '/api/schedules/changes')
    assert.lengthOf(known[0].lessons, 1)
  })

  test('shows an urgent change at once', async ({ client, assert }) => {
    const day = await publishDay(client)
    const lesson = await day.lessonOf(day.courses.maths.id)
    goTo('2026-10-04T21:00:00Z')
    const { browser: staff } = await signInStaff(client, 'school_life')
    const family = await signInAs(client, day.lea.id)
    const read = async () => {
      const { lessons } = await dataOf(family, 'GET', `/api/pupils/${day.lea.id}/schedule?${WEEK}`)
      return lessons.filter(({ isCancelled }: any) => isCancelled).length
    }
    assert.isNull(await day.act('PUT', lesson, 'cancellation', {}, staff))
    assert.equal(await read(), 0)
    assert.isNull(await day.act('POST', lesson, 'restore', {}, staff))
    assert.isNull(await day.act('PUT', lesson, 'cancellation', { isUrgent: true }, staff))
    assert.equal(await read(), 1)
  })
})

const idsOf = (rows: any[]): string[] => rows.map(({ id }) => id)

test.group('Day | outings', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('cancel the lessons of a class, and leave those that it shares', async ({
    client,
    assert,
  }) => {
    const day = await publishDay(client)
    const { browser } = day.school
    const outing = {
      groupId: day.classB.id,
      startsOn: MONDAY,
      startMinute: 480,
      endsOn: MONDAY,
      endMinute: 720,
    }
    const { lessons } = await dataOf(browser, 'POST', '/api/group-absences/preview', outing)
    const effect = (rows: any[]) =>
      rows.map(({ subject, isCancelled }) => [subject.name, isCancelled])
    const expected = [
      ['Mathématiques', true],
      ['Anglais', true],
      ['Espagnol', false],
    ]
    assert.deepEqual(effect(lessons), expected)
    assert.equal(await Occurrence.query().where('isCancelled', true).first(), null)

    const { id } = await dataOf(browser, 'POST', '/api/group-absences', outing)
    const again = await codeOf(browser, 'POST', '/api/group-absences', outing)
    assert.equal(again, 'E_ABSENCE_OVERLAP')
    const family = await signInAs(client, day.lea.id)
    const url = `/api/pupils/${day.lea.id}/schedule?${WEEK}`
    const seen = await dataOf(family, 'GET', url)
    assert.deepEqual(effect(seen.lessons), expected)
    assert.isTrue(seen.lessons.every(({ isAway }: any) => isAway))
    const { outings, settled } = await day.readDay()
    assert.lengthOf(outings, 1)
    assert.isTrue(settled.every(({ isOuting }: any) => isOuting))

    const end = { isUrgent: false }
    assert.isNull(await codeOf(browser, 'POST', `/api/group-absences/${id}/remove`, end))
    const back = await dataOf(family, 'GET', url)
    assert.isTrue(back.lessons.every(({ isCancelled, isAway }: any) => !isCancelled && !isAway))
  })

  test('take along teachers, who are then asked for elsewhere', async ({ client, assert }) => {
    const day = await publishDay(client)
    const { browser } = day.school
    const other = await Occurrence.query()
      .where({ heldOn: MONDAY })
      .whereHas('teachers', (teacher) => teacher.where('people.id', day.zoe.id))
      .firstOrFail()
    const outing = {
      ...{ groupId: day.classOfPaul.id, startsOn: MONDAY, startMinute: 480 },
      ...{ endsOn: MONDAY, endMinute: 1080, escortIds: [day.martin.id, day.zoe.id] },
    }
    const url = '/api/group-absences'
    const { left, alreadyAway } = await dataOf(browser, 'POST', `${url}/preview`, outing)
    assert.isEmpty(alreadyAway)
    assert.include(idsOf(left), other.id)
    assert.isEmpty(await TeacherAbsence.all())

    await day.declare(day.zoe.id, { duty: 'Jury' })
    const noted = await dataOf(browser, 'POST', url, outing)
    assert.deepEqual(noted.alreadyAway, [day.zoe.id])
    const { outings, absences, pending } = await day.readDay()
    assert.deepEqual(idsOf(outings[0].escorts), [day.martin.id])
    const duty = absences.find(({ teacher }: any) => teacher.id === day.martin.id)
    assert.deepInclude(duty, {
      ...{ kind: 'duty', title: `Sortie : ${day.classOfPaul.name}` },
      ...{ startMinute: 480, endMinute: 1080 },
    })
    assert.isTrue(
      pending.some(({ absentTeacherIds }: any) => absentTeacherIds.includes(day.martin.id))
    )

    const end = { isUrgent: false }
    assert.isNull(await codeOf(browser, 'POST', `${url}/${noted.id}/remove`, end))
    const kept = await TeacherAbsence.all()
    assert.deepEqual(
      kept.map(({ title }) => title),
      ['Jury']
    )
  })
})

test.group('Day | rights', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('keep the reason for the management, and note each reading', async ({ client, assert }) => {
    const day = await publishDay(client)
    const { id } = await day.declare(day.martin.id, { reason: 'Hospital' })
    const url = `/api/teacher-absences/${id}/reason`
    assert.equal(await codeOf(day.school.browser, 'GET', url), 'E_RIGHT_MISSING')
    assert.deepEqual(await dataOf(day.browser, 'GET', url), { reason: 'Hospital' })
    const lines = await listAccesses()
    assert.isTrue(
      lines.some(
        ({ action, targetId, personId }) =>
          action === 'absence.reason' && targetId === id && personId === day.manager.id
      )
    )
  })

  test('limit a role to the lessons of its levels', async ({ client, assert }) => {
    const day = await publishDay(client)
    const [second, first] = await Level.createMany([
      { name: '2de', position: 11 },
      { name: '1re', position: 12 },
    ])
    await day.classB.merge({ levelId: second.id }).save()
    await day.classOfPaul.merge({ levelId: first.id }).save()
    const { browser } = await signInStaff(client, 'school_life', [second.id])
    const cancel = async (courseId: string) =>
      day.act('PUT', await day.lessonOf(courseId), 'cancellation', {}, browser)
    assert.equal(await cancel(day.courses.sport.id), 'E_LESSON_NOT_FOUND')
    assert.equal(await cancel(day.courses.spanish.id), 'E_LESSON_NOT_FOUND')
    assert.isNull(await cancel(day.courses.maths.id))
    const outing = {
      groupId: day.classOfPaul.id,
      startsOn: MONDAY,
      startMinute: 480,
      endsOn: MONDAY,
      endMinute: 720,
    }
    assert.equal(
      await codeOf(browser, 'POST', '/api/group-absences', outing),
      'E_ABSENCE_NOT_FOUND'
    )
  })

  test('never open pupils to oneself with a lent right', async ({ client, assert }) => {
    const day = await publishDay(client)
    await day.courses.spanish.related('groups').detach([day.classB.id])
    await lendRights(day.manager.id, day.ines.id, 'timetable.change')
    const browser = await signInAs(client, day.ines.id)
    const lesson = await day.lessonOf(day.courses.maths.id)
    const choice = { teacherId: day.ines.id, absentId: day.martin.id }
    assert.equal(await day.act('PUT', lesson, 'substitute', choice, browser), 'E_LASTING_GAIN')
  })
})
