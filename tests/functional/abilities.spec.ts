import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Level from '#models/level'
import StaffRole from '#models/staff_role'
import RightSettings from '#services/right_settings'
import type { TestBrowser } from '#tests/helpers/browser'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { listAccesses } from '#tests/helpers/logs'
import { createPerson } from '#tests/helpers/people'
import { onSchoolDay } from '#tests/helpers/school_day'
import { protectPerson } from '#tests/helpers/second_step'
import { createTeaching } from '#tests/helpers/courses'
import { signInAs } from '#tests/helpers/signed_in'

const DAY = '2026-10-01'

/**
 * A route that each action opens. The other actions only choose what a route
 * shows.
 */
const OPENED = {
  'pupil.identity': ['GET', '/api/groups'],
  'family_account.manage': ['GET', '/api/people'],
  'person.update': ['PATCH', `/api/people/${randomUUID()}`],
  'staff.manage': ['GET', '/api/staff'],
  'log.read': ['GET', '/api/logs/security'],
  'school.update': ['PUT', '/api/school'],
  'rights.adjust': ['GET', '/api/settings/rights'],
  'pupil.enrol': ['POST', '/api/class-changes'],
  'placement.prepare': ['GET', `/api/years/${randomUUID()}/placement-wishes`],
  'form.manage': ['GET', `/api/years/${randomUUID()}/forms`],
  'class.manage': ['GET', '/api/teachers'],
  'structure.view': ['GET', '/api/levels'],
  'structure.manage': ['POST', '/api/levels'],
  'import.run': ['GET', '/api/imports'],
  'timetable.build': ['GET', `/api/timetables/${randomUUID()}/lessons`],
  'timetable.view': ['GET', '/api/schedules/choices'],
  'pupil.timetable': ['GET', `/api/pupils/${randomUUID()}/schedule`],
  'timetable.change': ['GET', '/api/days/2026-10-01'],
  'room.book': ['GET', '/api/bookings/free'],
  'absence.reason': ['GET', `/api/teacher-absences/${randomUUID()}/reason`],
  'absence.follow': ['GET', '/api/family/attendance'],
  'absence.justify': ['POST', `/api/family/pupils/${randomUUID()}/statements`],
  'attendance.call': ['GET', '/api/roll-calls/today'],
  'attendance.correct': ['GET', `/api/occurrences/${randomUUID()}/roll-call/changes`],
  'attendance.day': ['GET', '/api/attendance/days/2026-10-01'],
  'attendance.class': ['GET', '/api/attendance/classes/2026-10-01'],
  'attendance.handle': ['GET', '/api/absence-reasons'],
  'attendance.study': ['GET', '/api/gate?name=du'],
  'attendance.settings': ['POST', '/api/absence-reasons'],
  'record.write': ['GET', '/api/records/mine'],
  'record.handle': ['GET', '/api/incidents'],
  'record.class': ['GET', '/api/records/classes'],
  'record.follow': ['GET', '/api/family/record'],
  'record.sign': ['POST', '/api/family/record/signatures'],
  'sanction.pronounce': ['POST', `/api/measures/${randomUUID()}/pronouncement`],
  'detention.watch': ['GET', '/api/detentions/2026-10-01'],
  'support.manage': ['GET', '/api/support-plans'],
  'support.apply': ['GET', '/api/adjustments'],
  'photo.view': ['GET', `/api/groups/${randomUUID()}/photos`],
  'photo.change': ['DELETE', `/api/people/${randomUUID()}/photo`],
  'photo.import': ['POST', '/api/photos/matches'],
  'photo.allow': ['GET', `/api/family/pupils/${randomUUID()}/photo`],
  'display.manage': ['GET', '/api/displays'],
  'display.write': ['GET', '/api/display-messages'],
  'alert.start': ['GET', '/api/alerts'],
  'alert.end': ['POST', `/api/alerts/${randomUUID()}/end`],
  'alert.manage': ['GET', '/api/alert-models'],
} as const

async function codeOf(answer: ReturnType<TestBrowser['send']>): Promise<string | null> {
  const response = await answer
  return response.body().error?.code ?? null
}

async function listOpened(browser: TestBrowser) {
  const opened: string[] = []
  for (const [action, [method, url]] of Object.entries(OPENED)) {
    const body = method === 'GET' ? undefined : {}
    if ((await codeOf(browser.send(method, url, body))) !== 'E_RIGHT_MISSING') opened.push(action)
  }
  return opened
}

async function readSession(browser: TestBrowser) {
  const response = await browser.send('GET', '/api/auth/session')
  return response.body().data
}

async function assertMenu(browser: TestBrowser, assert: any) {
  const { actions, canLend } = await readSession(browser)
  const opening = actions.filter((action: string) => action in OPENED)
  assert.sameMembers(opening, await listOpened(browser))
  assert.equal(new Set(actions).size, actions.length)
  return { actions, canLend }
}

test.group('Abilities | session', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('lists what each role opens', async ({ client, assert }) => {
    const { martin, remi, lea } = await createFamilies()
    for (const role of ['admin', 'management', 'school_life', 'supervisor'] as const) {
      const { browser } = await signInStaff(client, role)
      const { canLend } = await assertMenu(browser, assert)
      assert.isTrue(canLend)
    }
    const teacher = await signInAs(client, martin.id)
    const { canLend: canTeacherLend } = await assertMenu(teacher, assert)
    assert.isTrue(canTeacherLend)
    for (const { id } of [remi, lea]) {
      const browser = await signInAs(client, id)
      const { canLend } = await assertMenu(browser, assert)
      assert.isFalse(canLend)
    }
  })

  test('lists a lent right, until it is taken back', async ({ client, assert }) => {
    await createFamilies()
    const manager = await signInStaff(client, 'management')
    const cpe = await signInStaff(client, 'school_life')
    const before = await assertMenu(cpe.browser, assert)
    assert.notInclude(before.actions, 'log.read')

    const loan = { borrowerId: cpe.person.id, actions: ['log.read'], from: DAY, until: DAY }
    const lent = await manager.browser.send('POST', '/api/delegations', loan)
    lent.assertStatus(200)
    const during = await assertMenu(cpe.browser, assert)
    assert.include(during.actions, 'log.read')

    await manager.browser.send('DELETE', `/api/delegations/${lent.body().data.id}`)
    const after = await assertMenu(cpe.browser, assert)
    assert.notInclude(after.actions, 'log.read')
  })

  test('says nothing before the second step', async ({ client, assert }) => {
    const { martin } = await createFamilies()
    const browser = await signInAs(client, martin.id)
    await StaffRole.create({ personId: martin.id, role: 'admin', startsOn: DAY })
    const setup = await readSession(browser)
    assert.deepEqual(setup, { step: 'setup', firstName: 'Claire', openedAt: setup.openedAt })
  })
})

test.group('Abilities | person', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  /**
   * Tries the real routes. Levels are refused for the management: the role is
   * checked last, and never given.
   */
  async function tryRoutes(browser: TestBrowser, id: string) {
    const role = { personId: id, role: 'management', levelIds: [randomUUID()], from: DAY }
    const given = await codeOf(browser.send('POST', '/api/staff', role))
    return {
      account: await codeOf(browser.send('POST', '/api/accounts/codes', { personIds: [id] })),
      record: await codeOf(browser.send('PATCH', `/api/people/${id}`, {})),
      staffRecord: await codeOf(browser.send('PATCH', `/api/staff/people/${id}`, {})),
      roles: given === 'E_ROLE_LEVELS' ? null : given,
    }
  }

  async function signInWith(client: ApiClient, personId: string, role: 'admin' | 'management') {
    await StaffRole.create({ personId, role, startsOn: '2026-09-01' })
    return signInAs(client, personId)
  }

  test('tells what the routes would refuse', async ({ client, assert }) => {
    const { lea, paul, marc, remi, martin, substitute, classB } = await createFamilies()
    await addGuardian(remi, paul)
    const alone = await createPerson('Zoé', 'Sanslien')
    const admin = await signInStaff(client, 'admin')
    const cpe = await signInStaff(client, 'school_life', [classB.levelId!])
    const manager = await signInStaff(client, 'management')
    const readers = {
      admin: admin.browser,
      manager: manager.browser,
      cpe: cpe.browser,
      mother: await signInWith(client, martin.id, 'admin'),
      father: await signInWith(client, marc.id, 'management'),
    }
    const targets = [lea, paul, marc, remi, martin, substitute, alone, admin.person, cpe.person]
    const refusals = new Set<string | null>()
    for (const [name, browser] of Object.entries(readers)) {
      for (const { id, firstName, lastName } of targets) {
        const response = await browser.send('GET', `/api/people/${id}`)
        if (response.status() === 404) continue

        const { blocked } = response.body().data
        assert.deepEqual(blocked, await tryRoutes(browser, id), `${name}: ${firstName} ${lastName}`)
        for (const code of Object.values<string | null>(blocked)) refusals.add(code)
      }
    }
    assert.sameMembers(
      [...refusals],
      [
        null,
        'E_RIGHT_MISSING',
        'E_PERSON_NOT_FOUND',
        'E_OWN_FAMILY',
        'E_STAFF_ACCOUNT',
        'E_OUT_OF_SCOPE',
      ]
    )
  })

  test('tells who has a second step, only to those who can remove it', async ({
    client,
    assert,
  }) => {
    const { remi, martin } = await createFamilies()
    const { browser } = await signInStaff(client, 'school_life')
    const read = async (id: string) => {
      const response = await browser.send('GET', `/api/people/${id}`)
      return response.body().data.hasSecondStep
    }
    assert.isFalse(await read(remi.id))
    for (const { id } of [remi, martin]) {
      await signInAs(client, id)
      await protectPerson(id)
    }
    assert.isTrue(await read(remi.id))
    assert.isNull(await read(martin.id))
  })

  test('shows the children of a guardian who can be seen', async ({ client, assert }) => {
    const { marc, lea, paul, pupilOfMartin, classB } = await createFamilies()
    await addGuardian(marc, pupilOfMartin, 'full', { endsOn: '2026-09-30' })
    const manager = await signInStaff(client, 'management')
    const cpe = await signInStaff(client, 'school_life', [classB.levelId!])
    const admin = await signInStaff(client, 'admin')
    const read = async (browser: TestBrowser) => {
      const response = await browser.send('GET', `/api/people/${marc.id}`)
      return response.body().data.wards
    }
    const childLea = { id: lea.id, firstName: 'Léa', lastName: 'Martin', access: 'full' }
    const childPaul = { id: paul.id, firstName: 'Paul', lastName: 'Martin', access: 'full' }
    assert.deepEqual(await read(manager.browser), [childLea, childPaul])
    assert.deepEqual(await read(cpe.browser), [childLea])
    assert.isEmpty(await read(admin.browser))

    const lines = await listAccesses()
    const used = lines.filter(({ personId }) => personId === cpe.person.id)
    assert.include(
      used.map(({ action }) => action),
      'pupil.guardians'
    )
  })
})

test.group('Abilities | planned access', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('shows the next change of a guardian', async ({ client, assert }) => {
    const { lea, marc, martin, remi } = await createFamilies()
    const { browser } = await signInStaff(client, 'management')
    const url = `/api/pupils/${lea.id}/guardians`
    await browser.send('PUT', `${url}/${marc.id}`, { access: 'none', from: '2026-10-05' })
    await browser.send('POST', url, { personId: remi.id, access: 'follow', from: '2026-10-08' })

    const response = await browser.send('GET', `/api/pupils/${lea.id}`)
    const { guardians } = response.body().data
    assert.deepEqual(
      guardians.map(({ id, access, next }: Record<string, unknown>) => ({ id, access, next })),
      [
        { id: martin.id, access: 'full', next: null },
        { id: marc.id, access: 'full', next: { access: 'none', from: '2026-10-05' } },
        { id: remi.id, access: null, next: { access: 'follow', from: '2026-10-08' } },
      ]
    )
  })

  test('hides it from a teacher', async ({ client, assert }) => {
    const { lea, marc, remi, substitute, classB } = await createFamilies()
    await new RightSettings().set('teacher.pupil.guardians', true)
    const teaching = { teacherId: substitute.id, groupId: classB.id, subject: 'Anglais' }
    await createTeaching({ ...teaching, startsOn: DAY })
    const manager = await signInStaff(client, 'management')
    const url = `/api/pupils/${lea.id}/guardians`
    await manager.browser.send('PUT', `${url}/${marc.id}`, { access: 'none', from: '2026-10-05' })
    await addGuardian(remi, lea, 'full', { startsOn: '2026-10-08' })

    const teacher = await signInAs(client, substitute.id)
    const response = await teacher.send('GET', `/api/pupils/${lea.id}`)
    const { guardians } = response.body().data
    assert.lengthOf(guardians, 2)
    for (const { access, next } of guardians) assert.deepEqual([access, next], [null, null])
  })
})

test.group('Levels', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are listed in their order', async ({ client, assert }) => {
    await createFamilies()
    await Level.create({ name: 'Première', position: 2 })
    await Level.create({ name: 'Troisième', position: 0 })
    const admin = await signInStaff(client, 'admin')
    const response = await admin.browser.send('GET', '/api/levels')
    const levels = response.body().data
    assert.deepEqual(
      levels.map(({ name }: { name: string }) => name),
      ['Troisième', 'Seconde', 'Première']
    )
    assert.sameMembers(Object.keys(levels[0]), ['id', 'name', 'shortName'])
  })
})
