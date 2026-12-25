import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import SchoolYear from '#models/school_year'
import Teaching from '#models/teaching'
import type { TestBrowser } from '#tests/helpers/browser'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { listAccesses } from '#tests/helpers/logs'
import { onSchoolDay } from '#tests/helpers/school_day'

async function setup(client: ApiClient) {
  const school = await createFamilies()
  return {
    ...school,
    admin: await signInStaff(client, 'admin'),
    manager: await signInStaff(client, 'management'),
    cpe: await signInStaff(client, 'school_life', [school.classB.levelId!]),
  }
}

async function find({ browser }: { browser: TestBrowser }, search: string) {
  const response = await browser.send('GET', `/api/people?search=${encodeURIComponent(search)}`)
  const [{ classes, functions, subjects, guardians, children }] = response.body().data.people
  return { classes, functions, subjects, guardians, children }
}

const NOTHING = { classes: [], functions: [], subjects: [], guardians: 0, children: 0 }

test.group('People | details', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('give the class of a pupil, and count the guardians', async ({ client, assert }) => {
    const { manager, classB } = await setup(client)
    const expected = { ...NOTHING, classes: [classB.name], guardians: 2 }
    assert.deepEqual(await find(manager, 'léa martin'), expected)
  })

  test('give the subjects of a teacher once, and count the children', async ({
    client,
    assert,
  }) => {
    const { manager, martin, classOfPaul } = await setup(client)
    const [first] = await Teaching.query().where({ teacherId: martin.id })
    const more = { teacherId: martin.id, groupId: classOfPaul.id, startsOn: '2026-09-01' }
    await Teaching.create({ ...more, subject: first.subject })
    await Teaching.create({ ...more, subject: 'Arts', endsOn: '2026-09-30' })
    const { subjects, children, functions } = await find(manager, 'claire martin')
    assert.deepEqual(subjects, [first.subject])
    assert.isAbove(children, 0)
    assert.deepEqual(functions, [])
  })

  test('give the role of the staff with its levels', async ({ client, assert }) => {
    const { admin, manager, cpe, classB } = await setup(client)
    await classB.load('level')
    await cpe.person.merge({ firstName: 'Célia' }).save()
    await manager.person.merge({ firstName: 'Jade' }).save()
    const { functions } = await find(admin, 'célia')
    assert.deepEqual(functions, [{ role: 'school_life', levels: [classB.level.name] }])
    const jade = await find(admin, 'jade')
    assert.deepEqual(jade.functions, [{ role: 'management', levels: [] }])

    await cpe.person.related('staffRoles').query().update({ endsOn: '2026-09-30' })
    const former = await find(admin, 'célia')
    assert.deepEqual(former.functions, [])
  })

  test('forget the ended links and those without access', async ({ client, assert }) => {
    const { manager, lea, marc } = await setup(client)
    await Enrolment.query().where({ pupilId: lea.id }).update({ endsOn: '2026-09-30' })
    await marc.related('wards').query().where({ pupilId: lea.id }).update({ access: 'none' })
    const { classes, guardians } = await find(manager, 'léa martin')
    assert.deepEqual(classes, [])
    assert.equal(guardians, 1)
    const { children } = await find(manager, 'marc martin')
    assert.equal(children, 1)
  })

  test('hide the links from those who cannot read them', async ({ client, assert }) => {
    const { admin } = await setup(client)
    const { classes, guardians, children } = await find(admin, 'léa martin')
    assert.lengthOf(classes, 1)
    assert.isNull(guardians)
    assert.isNull(children)
  })

  test('count and name only what a limited role follows', async ({ client, assert }) => {
    const { manager, cpe, lea, paul } = await setup(client)
    const all = await find(manager, 'marc martin')
    const some = await find(cpe, 'marc martin')
    assert.deepEqual([all.children, some.children], [2, 1])
    await addGuardian(paul, lea)
    const shown = await find(manager, 'paul martin')
    const hidden = await find(cpe, 'paul martin')
    assert.deepEqual([shown.classes, hidden.classes], [['1re A'], []])
  })

  test('forget the links without a last day of a former year', async ({ client, assert }) => {
    const { manager, martin, marc } = await setup(client)
    const year = await SchoolYear.create({
      name: '2025-2026',
      startsOn: '2025-09-01',
      endsOn: '2026-08-31',
    })
    const oldClass = await Group.create({ schoolYearId: year.id, kind: 'class', name: '3e A' })
    const link = { teacherId: martin.id, groupId: oldClass.id, startsOn: '2025-09-01' }
    await Teaching.create({ ...link, subject: 'Latin' })
    await Enrolment.create({
      pupilId: marc.id,
      groupId: oldClass.id,
      kind: 'class',
      startsOn: '2025-09-01',
    })
    const { subjects } = await find(manager, 'claire martin')
    const { classes } = await find(manager, 'marc martin')
    assert.deepEqual([subjects, classes], [['Mathématiques'], []])
  })
  test('name the lender when only a loan gives the counts', async ({ client, assert }) => {
    const { manager, cpe, admin } = await setup(client)
    const loan = { from: '2026-10-01', until: '2026-10-15', actions: ['pupil.guardians'] }
    await manager.browser.send('POST', '/api/delegations', { ...loan, borrowerId: admin.person.id })
    await manager.browser.send('POST', '/api/delegations', { ...loan, borrowerId: cpe.person.id })
    const { guardians } = await find(admin, 'léa martin')
    assert.equal(guardians, 2)
    await find(manager, 'léa martin')
    const accesses = await listAccesses()
    const lines = accesses.filter(({ action }) => action === 'pupil.guardians')
    assert.deepEqual(
      lines.map(({ personId, lentBy }) => ({ personId, lentBy })),
      [{ personId: admin.person.id, lentBy: manager.person.id }]
    )
    await find(cpe, 'léa martin')
    const after = await listAccesses()
    assert.isDefined(
      after.find(({ action, personId, lentBy }) => {
        const isCpe = personId === cpe.person.id && lentBy === manager.person.id
        return action === 'pupil.guardians' && isCpe
      })
    )
  })
})
