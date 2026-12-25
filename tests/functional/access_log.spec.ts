import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import router from '@adonisjs/core/services/router'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import DataAccess from '#models/data_access'
import { bulkInsert } from '#services/bulk_insert'
import DelegationService from '#services/delegation_service'
import EnrolmentService from '#services/enrolment_service'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Level from '#models/level'
import Person from '#models/person'
import StaffRole from '#models/staff_role'
import { middleware } from '#start/kernel'
import { breakLog, listAccesses } from '#tests/helpers/logs'
import { createPerson } from '#tests/helpers/people'
import { createReferenceSchool } from '#tests/helpers/school'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createTeaching } from '#tests/helpers/courses'
import { createStaff, signInAs } from '#tests/helpers/signed_in'

router.get('/api/test/silent', () => ({ secret: 'shown' })).use(middleware.access('pupil.identity'))

router
  .post('/api/test/change', async ({ request, changed, signedIn }) => {
    const { mode } = request.body()
    await db.transaction(async (trx) => {
      await Person.query({ client: trx }).update({ phone: 'changed' })
      const grants = mode === 'without right' ? [] : signedIn.rights.of('pupil.identity')
      if (mode !== 'silent') await changed(trx, { kind: 'person', id: null }, grants)
      if (mode === 'late failure') throw new Error('late')
    })
    return { done: true }
  })
  .use(middleware.access('pupil.identity'))

test.group('Access log | changes', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  async function setup(client: ApiClient) {
    const { martin } = await createReferenceSchool()
    const browser = await signInAs(client, martin.id)
    return async (mode: string) => {
      const response = await browser.send('POST', '/api/test/change', { mode })
      const changed = await Person.query().where('phone', 'changed')
      const lines = await DataAccess.query().where('isChange', true)
      return { status: response.status(), isChanged: changed.length > 0, lines: lines.length }
    }
  }

  test('are written with their line, or not at all', async ({ client, assert }) => {
    const change = await setup(client)
    const nothing = { status: 500, isChanged: false, lines: 0 }
    assert.deepEqual(await change('late failure'), nothing)
    assert.deepEqual(await change('without right'), nothing)
    assert.deepEqual(await change('fine'), { status: 200, isChanged: true, lines: 1 })
  })

  test('are cancelled when the line cannot be written', async ({ client, assert, cleanup }) => {
    const change = await setup(client)
    await breakLog('data_accesses', cleanup)
    assert.deepEqual(await change('fine'), { status: 500, isChanged: false, lines: 0 })
  })

  test('must be declared', async ({ client, assert }) => {
    const change = await setup(client)
    const { status } = await change('silent')
    assert.equal(status, 500)
  })
})

test.group('Access log', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('writes one line for a list, however long', async ({ client, assert }) => {
    const { martin, classB } = await createReferenceSchool()
    const pupils = Array.from({ length: 30 }, (_, index) => ({
      id: randomUUID(),
      firstName: `P${index}`,
      lastName: 'Test',
    }))
    await db.transaction(async (trx) => {
      await bulkInsert(Person, pupils, trx)
      const link = { groupId: classB.id, kind: 'class' as const, startsOn: '2026-09-01' }
      const links = pupils.map(({ id }) => ({ id: randomUUID(), pupilId: id, ...link }))
      await bulkInsert(Enrolment, links, trx)
    })
    const browser = await signInAs(client, martin.id)
    const response = await browser.send('GET', `/api/groups/${classB.id}/pupils`)
    assert.lengthOf(response.body().data, 32)
    assert.deepEqual(await listAccesses(), [
      {
        personId: martin.id,
        lentBy: null,
        action: 'pupil.identity',
        targetKind: 'group',
        targetId: classB.id,
        isRefused: false,
      },
    ])
    await browser.send('GET', '/api/groups')
    const lists = await DataAccess.query().where('targetKind', 'list')
    assert.deepEqual(
      lists.map(({ targetId, isRefused }) => ({ targetId, isRefused })),
      [{ targetId: null, isRefused: false }]
    )
  })

  test('leaves no line for a pupil who reads their own page', async ({ client, assert }) => {
    const { paul } = await createReferenceSchool()
    const browser = await signInAs(client, paul.id)
    const response = await browser.send('GET', `/api/pupils/${paul.id}`)
    response.assertStatus(200)
    const list = await browser.send('GET', '/api/groups')
    list.assertStatus(200)
    assert.isEmpty(await listAccesses())
  })

  test('tells each right used, and who lent it', async ({ client, assert }) => {
    const { pupilOfMartin, classB } = await createReferenceSchool()
    const manager = await createStaff('management')
    await signInAs(client, manager.id)
    const teacher = await createPerson('Jean', 'Prof')
    const link = { teacherId: teacher.id, groupId: classB.id, subject: 'Anglais' }
    await createTeaching({ ...link, startsOn: '2026-09-01' })
    await new DelegationService().lend({
      lenderId: manager.id,
      borrowerId: teacher.id,
      actions: ['pupil.identity', 'pupil.record'],
      from: '2026-09-01',
      until: '2026-12-01',
      source: null,
    })
    const browser = await signInAs(client, teacher.id)
    await browser.send('GET', `/api/pupils/${pupilOfMartin.id}`)
    const lines = await listAccesses()
    assert.deepEqual(
      lines.map(({ action, lentBy, targetId }) => ({ action, lentBy, targetId })),
      [
        { action: 'pupil.identity', lentBy: null, targetId: pupilOfMartin.id },
        { action: 'pupil.record', lentBy: manager.id, targetId: pupilOfMartin.id },
      ]
    )
  })

  test('tells the loan that adds pupils to a list', async ({ client, assert }) => {
    const { lea, classmateOfPaul } = await createReferenceSchool()
    const spanish = await Group.findByOrFail('name', 'Espagnol 1')
    for (const { id: pupilId } of [lea, classmateOfPaul]) {
      await new EnrolmentService().enrol({ pupilId, groupId: spanish.id, from: '2026-09-01' })
    }
    const manager = await createStaff('management')
    await signInAs(client, manager.id)
    const counsellor = await createStaff('school_life')
    const role = await StaffRole.findByOrFail('personId', counsellor.id)
    const level = await Level.findByOrFail('name', 'Seconde')
    await role.related('levels').attach([level.id])
    const browser = await signInAs(client, counsellor.id)
    const read = async () => {
      await DataAccess.query().delete()
      const response = await browser.send('GET', `/api/groups/${spanish.id}/pupils`)
      const lines = await listAccesses()
      return { shown: response.body().data.length, lenders: lines.map(({ lentBy }) => lentBy) }
    }
    assert.deepEqual(await read(), { shown: 1, lenders: [null] })
    await new DelegationService().lend({
      lenderId: manager.id,
      borrowerId: counsellor.id,
      actions: ['pupil.identity'],
      from: '2026-09-01',
      until: '2026-12-01',
      source: null,
    })
    const { shown, lenders } = await read()
    assert.equal(shown, 2)
    assert.sameMembers(lenders, [null, manager.id])
    await new EnrolmentService().leave({
      pupilId: classmateOfPaul.id,
      groupId: spanish.id,
      on: '2026-09-30',
    })
    assert.deepEqual(await read(), { shown: 1, lenders: [null] })
  })

  test('tells what was refused, with the identifier asked for', async ({ client, assert }) => {
    const { martin, classmateOfPaul, classOfPaul } = await createReferenceSchool()
    const invented = randomUUID()
    const browser = await signInAs(client, martin.id)
    await browser.send('GET', `/api/pupils/${classmateOfPaul.id}`)
    await browser.send('GET', `/api/pupils/${invented.toUpperCase()}`)
    await browser.send('GET', `/api/groups/${classOfPaul.id}/pupils`)
    const invalid = await browser.send('GET', '/api/pupils/12')
    invalid.assertStatus(422)

    const nobody = await createPerson('Sans', 'Lien')
    const other = await signInAs(client, nobody.id)
    await other.send('GET', `/api/pupils/${classmateOfPaul.id}`)
    await other.send('GET', '/api/pupils/not-an-id')

    const refused = { lentBy: null, action: 'pupil.identity', isRefused: true }
    const byMartin = { ...refused, personId: martin.id }
    const byNobody = { ...refused, personId: nobody.id, targetKind: null }
    assert.deepEqual(await listAccesses(), [
      { ...byMartin, targetKind: 'pupil', targetId: classmateOfPaul.id },
      { ...byMartin, targetKind: 'pupil', targetId: invented },
      { ...byMartin, targetKind: 'group', targetId: classOfPaul.id },
      { ...byNobody, targetId: classmateOfPaul.id },
      { ...byNobody, targetId: null },
    ])
  })

  test('shows nothing when the line cannot be written', async ({ client, assert, cleanup }) => {
    const { martin, paul, classmateOfPaul } = await createReferenceSchool()
    const browser = await signInAs(client, martin.id)
    await breakLog('data_accesses', cleanup)
    for (const { id } of [paul, classmateOfPaul]) {
      const response = await browser.send('GET', `/api/pupils/${id}`)
      response.assertStatus(500)
      assert.notInclude(response.text(), 'Paul')
      assert.notProperty(response.body(), 'data')
    }
  })

  test('refuses a route that does not tell what it shows', async ({ client, assert }) => {
    const { martin } = await createReferenceSchool()
    const browser = await signInAs(client, martin.id)
    const response = await browser.send('GET', '/api/test/silent')
    response.assertStatus(500)
    assert.include(response.body().error.message, '/api/test/silent')
    assert.notInclude(response.text(), 'shown')
  })

  test('keeps the lines of a person who was deleted', async ({ client, assert }) => {
    const { martin, pupilOfMartin, classB } = await createReferenceSchool()
    const browser = await signInAs(client, martin.id)
    await browser.send('GET', `/api/pupils/${pupilOfMartin.id}`)
    const link = { pupilId: pupilOfMartin.id, groupId: classB.id }
    await new EnrolmentService().leave({ ...link, on: '2026-10-01' })
    await Enrolment.query().where('pupilId', pupilOfMartin.id).delete()
    await pupilOfMartin.delete()
    const [line] = await listAccesses()
    assert.equal(line.targetId, pupilOfMartin.id)
  })
})
