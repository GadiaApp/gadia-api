import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import AccountService from '#services/account_service'
import type { TestBrowser } from '#tests/helpers/browser'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { listAccesses } from '#tests/helpers/logs'
import { createPerson } from '#tests/helpers/people'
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

async function list({ browser }: { browser: TestBrowser }, filters: Record<string, string>) {
  const response = await browser.send('GET', `/api/people?${new URLSearchParams(filters)}`)
  const { data, error } = response.body()
  if (error) return error.code
  return data.people.map(({ firstName }: { firstName: string }) => firstName).sort()
}

test.group('People | filters', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('keep the pupils of a class and their guardians', async ({ client, assert }) => {
    const { manager, classB } = await setup(client)
    const groupId = classB.id
    assert.deepEqual(await list(manager, { groupId, kind: 'pupil' }), ['Léa', 'Nina'])
    assert.deepEqual(await list(manager, { groupId, kind: 'guardian' }), ['Claire', 'Marc', 'Rémi'])
    const everybody = ['Claire', 'Léa', 'Marc', 'Nina', 'Rémi']
    assert.deepEqual(await list(manager, { groupId }), everybody)
    assert.deepEqual(await list(manager, { groupId, kind: 'pupil', search: 'martin' }), ['Léa'])
  })

  test('forget who left the class or lost the access', async ({ client, assert }) => {
    const { manager, classB, lea, marc } = await setup(client)
    const groupId = classB.id
    await Enrolment.query().where({ pupilId: lea.id }).update({ endsOn: '2026-09-30' })
    assert.deepEqual(await list(manager, { groupId }), ['Nina', 'Rémi'])

    await Enrolment.query().where({ pupilId: lea.id }).update({ endsOn: null })
    await marc.related('wards').query().update({ access: 'none' })
    assert.deepEqual(await list(manager, { groupId, kind: 'guardian' }), ['Claire', 'Rémi'])
    assert.notInclude(await list(manager, { groupId }), 'Marc')
    assert.notInclude(await list(manager, { kind: 'guardian' }), 'Marc')
  })

  test('keep one kind of people, those of the next days included', async ({ client, assert }) => {
    const { admin, manager, classOfPaul } = await setup(client)
    const newcomer = await createPerson('Ines', 'Roy')
    const link = { pupilId: newcomer.id, groupId: classOfPaul.id, kind: 'class' as const }
    await Enrolment.create({ ...link, startsOn: '2026-11-02' })
    assert.deepEqual(await list(manager, { kind: 'pupil' }), [
      'Ines',
      'Léa',
      'Nina',
      'Oscar',
      'Paul',
    ])
    assert.deepEqual(await list(manager, { kind: 'staff' }), ['Claire'])
    const staff = await list(admin, { kind: 'staff' })
    assert.includeMembers(staff, ['Claire', 'Hugo', 'Staff'])
    assert.notInclude(staff, 'Léa')
  })

  test('keep one state of the accounts', async ({ client, assert }) => {
    const { manager, lea, paul, marc, remi } = await setup(client)
    const states = { pending: lea, active: paul, disabled: marc } as const
    for (const [status, { id: personId }] of Object.entries(states)) {
      await new AccountService().create([personId])
      await Account.query()
        .where({ personId })
        .update({ status, passwordHash: status === 'pending' ? null : 'x' })
    }
    assert.deepEqual(await list(manager, { status: 'pending' }), ['Léa'])
    assert.deepEqual(await list(manager, { status: 'active' }), ['Paul'])
    assert.deepEqual(await list(manager, { status: 'disabled' }), ['Marc'])
    const without = await list(manager, { status: 'none' })
    assert.include(without, remi.firstName)
    for (const { firstName } of Object.values(states)) assert.notInclude(without, firstName)
  })

  test('never show anybody out of reach', async ({ client, assert }) => {
    const { cpe, admin, classB, classOfPaul, paul, marc } = await setup(client)
    assert.deepEqual(await list(cpe, { kind: 'pupil' }), ['Léa', 'Nina'])
    assert.deepEqual(await list(cpe, { kind: 'guardian' }), ['Claire', 'Marc', 'Rémi'])
    assert.equal(await list(cpe, { groupId: classOfPaul.id }), 'E_GROUP_NOT_FOUND')
    assert.equal(await list(admin, { groupId: randomUUID() }), 'E_GROUP_NOT_FOUND')

    const { schoolYearId, levelId } = classB
    const mixed = await Group.create({ schoolYearId, levelId, kind: 'group', name: 'Chorale' })
    await Enrolment.create({
      pupilId: paul.id,
      groupId: mixed.id,
      kind: 'group',
      startsOn: '2026-09-01',
    })
    assert.isEmpty(await list(cpe, { groupId: mixed.id }))
    assert.include(await list(admin, { groupId: mixed.id }), marc.firstName)
  })

  test('are paged and counted together', async ({ client, assert }) => {
    const { manager, paul, lea, classOfPaul } = await setup(client)
    for (let number = 0; number < 51; number++) {
      await addGuardian(await createPerson('Jean', 'Dupont'), paul)
    }
    await addGuardian(await createPerson('Luc', 'Dupont'), lea)
    const filters = { groupId: classOfPaul.id, kind: 'guardian', search: 'dupont' }
    assert.lengthOf(await list(manager, filters), 50)
    assert.lengthOf(await list(manager, { ...filters, page: '2' }), 1)
  })

  test('log the class that was read, or refused', async ({ client, assert }) => {
    const { cpe, classB, classOfPaul } = await setup(client)
    await list(cpe, { groupId: classB.id })
    await list(cpe, { groupId: classOfPaul.id })
    await list(cpe, { kind: 'pupil' })
    const lines = await listAccesses()
    assert.sameDeepMembers(
      lines.map(({ targetKind, targetId, isRefused }) => ({ targetKind, targetId, isRefused })),
      [
        { targetKind: 'group', targetId: classB.id, isRefused: false },
        { targetKind: 'group', targetId: classOfPaul.id, isRefused: true },
        { targetKind: 'list', targetId: null, isRefused: false },
      ]
    )
  })

  test('refuse unknown values', async ({ client, assert }) => {
    const { manager } = await setup(client)
    for (const filters of [{ kind: 'cat' }, { status: 'x' }, { groupId: 'x' }]) {
      const response = await manager.browser.send(
        'GET',
        `/api/people?${new URLSearchParams(filters as unknown as Record<string, string>)}`
      )
      assert.equal(response.status(), 422)
    }
  })
})
