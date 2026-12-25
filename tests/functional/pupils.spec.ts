import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Person from '#models/person'
import Guardianship from '#models/guardianship'
import StaffRole, { type StaffRoleName } from '#models/staff_role'
import { today } from '#services/calendar'
import GuardianshipService from '#services/guardianship_service'
import RightSettings from '#services/right_settings'
import type { TestBrowser } from '#tests/helpers/browser'
import { createPerson } from '#tests/helpers/people'
import { createReferenceSchool } from '#tests/helpers/school'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createTeaching } from '#tests/helpers/courses'
import { createStaff, signInAs } from '#tests/helpers/signed_in'

async function signInStaff(client: ApiClient, role: StaffRoleName) {
  const { id } = await createStaff(role)
  return signInAs(client, id)
}

async function read(browser: TestBrowser, url: string) {
  const response = await browser.send('GET', url)
  response.assertStatus(200)
  return response.body().data
}

/**
 * Error without the identifier of the request, the only part that changes
 */
async function refusal(browser: TestBrowser, url: string) {
  const response = await browser.send('GET', url)
  const { requestId, ...body } = response.body()
  return { status: response.status(), body }
}

test.group('Pupils', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('show Mrs Martin her class and her children', async ({ client, assert }) => {
    const school = await createReferenceSchool()
    const browser = await signInAs(client, school.martin.id)
    const groups = await read(browser, '/api/groups')
    assert.deepEqual(groups, [
      { id: school.classB.id, kind: 'class', name: '2de B', level: 'Seconde' },
    ])
    const pupils = await read(browser, `/api/groups/${school.classB.id}/pupils`)
    assert.deepEqual(pupils, [
      { id: school.lea.id, firstName: 'Léa', lastName: 'Martin' },
      { id: school.pupilOfMartin.id, firstName: 'Nina', lastName: 'Roussel' },
    ])

    const paul = await read(browser, `/api/pupils/${school.paul.id}`)
    assert.equal(paul.firstName, 'Paul')
    assert.deepEqual(paul.groups, [{ id: school.classOfPaul.id, kind: 'class', name: '1re A' }])
    assert.isNotNull(paul.record)
    assert.isNull(paul.guardians)
    const nina = await read(browser, `/api/pupils/${school.pupilOfMartin.id.toUpperCase()}`)
    assert.isNull(nina.record)
    assert.isNull(nina.guardians)
  })

  test('answer the same for a pupil out of reach and an invented one', async ({
    client,
    assert,
  }) => {
    const { martin, classmateOfPaul, classOfPaul } = await createReferenceSchool()
    const browser = await signInAs(client, martin.id)
    const pupil = await refusal(browser, `/api/pupils/${classmateOfPaul.id}`)
    assert.equal(pupil.status, 404)
    assert.equal(pupil.body.error.code, 'E_PUPIL_NOT_FOUND')
    assert.deepEqual(await refusal(browser, `/api/pupils/${randomUUID()}`), pupil)
    assert.deepEqual(await refusal(browser, `/api/pupils/${martin.id}`), pupil)

    const list = await refusal(browser, `/api/groups/${classOfPaul.id}/pupils`)
    assert.equal(list.status, 404)
    assert.deepEqual(await refusal(browser, `/api/groups/${randomUUID()}/pupils`), list)
  })

  test('list no class to a pupil or a guardian', async ({ client, assert }) => {
    const { paul, classOfPaul } = await createReferenceSchool()
    const father = await createPerson('Marc', 'Martin')
    const link = { pupilId: paul.id, guardianId: father.id, access: 'full' as const }
    await new GuardianshipService().setAccess({ ...link, from: '2026-09-01' })
    for (const { id } of [paul, father]) {
      const browser = await signInAs(client, id)
      assert.isEmpty(await read(browser, '/api/groups'))
      const list = await refusal(browser, `/api/groups/${classOfPaul.id}/pupils`)
      assert.equal(list.status, 404)
      const file = await read(browser, `/api/pupils/${paul.id}`)
      assert.equal(file.firstName, 'Paul')
    }
  })

  test('sort the names as a French list', async ({ client, assert }) => {
    const { martin, lea, pupilOfMartin, classB } = await createReferenceSchool()
    await lea.merge({ lastName: 'Zola' }).save()
    await pupilOfMartin.merge({ usageName: 'Évrard' }).save()
    const browser = await signInAs(client, martin.id)
    const pupils = await read(browser, `/api/groups/${classB.id}/pupils`)
    assert.deepEqual(
      pupils.map(({ lastName }: { lastName: string }) => lastName),
      ['Évrard', 'Zola']
    )
  })
})

test.group('Pupils | hidden address', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  const HOME = {
    contactEmail: 'home@example.test',
    phone: '+33639980000',
    postalAddress: '1 rue A',
  }

  /**
   * Léa lives with her mother, who hides her address from the father
   */
  async function setup() {
    const school = await createReferenceSchool()
    const father = await createPerson('Marc', 'Martin')
    const former = await createPerson('Luc', 'Autre')
    const from = '2026-09-01'
    const pupilId = school.lea.id
    const guardians = new GuardianshipService()
    await guardians.setAccess({ pupilId, guardianId: father.id, access: 'full', from })
    await guardians.setAccess({ pupilId, guardianId: former.id, access: 'none', from })
    await Person.query().whereIn('id', [pupilId, school.martin.id]).update(HOME)
    await school.martin.merge({ isContactConfidential: true }).save()
    return { ...school, father, former, url: `/api/pupils/${pupilId}` }
  }

  test('is not shown to the father nor on the page of the pupil', async ({ client, assert }) => {
    const { father, lea, url } = await setup()
    for (const { id } of [father, lea]) {
      const browser = await signInAs(client, id)
      const response = await browser.send('GET', url)
      for (const secret of Object.values(HOME)) assert.notInclude(response.text(), secret)
      assert.isTrue(response.body().data.record.isContactHidden)
      assert.isNull(response.body().data.guardians)
    }
  })

  test('is shown to the mother, the school life and the management', async ({ client, assert }) => {
    const { martin, father, former, url } = await setup()
    const mother = await signInAs(client, martin.id)
    const seen = await read(mother, url)
    assert.deepInclude(seen.record, { ...HOME, isContactHidden: false })

    for (const role of ['school_life', 'management'] as const) {
      const browser = await signInStaff(client, role)
      const { record, guardians } = await read(browser, url)
      assert.deepInclude(record, HOME)
      assert.deepEqual(
        guardians.map(({ id, access }: { id: string; access: string }) => [id, access]),
        [
          [former.id, 'none'],
          [martin.id, 'full'],
          [father.id, 'full'],
        ]
      )
      assert.deepInclude(guardians[1], HOME)
    }
  })

  test('is not shown to the administrator nor to a teacher', async ({ client, assert }) => {
    const { substitute, father, former, martin, classB, url } = await setup()
    const admin = await signInStaff(client, 'admin')
    const seen = await read(admin, url)
    assert.isNull(seen.record)
    assert.isNull(seen.guardians)

    await new RightSettings().set('teacher.pupil.guardians', true)
    const link = { teacherId: substitute.id, groupId: classB.id, subject: 'Anglais' }
    await createTeaching({ ...link, startsOn: today() })
    const teacher = await signInAs(client, substitute.id)
    const response = await teacher.send('GET', url)
    for (const secret of Object.values(HOME)) assert.notInclude(response.text(), secret)
    const { record, guardians } = response.body().data
    assert.isNull(record)
    assert.sameMembers(
      guardians.map(({ id }: { id: string }) => id),
      [father.id, martin.id]
    )
    assert.notInclude(response.text(), former.id)
    assert.isNull(guardians[0].access)
  })

  test('stays hidden from a father who also works at the school', async ({ client, assert }) => {
    const { father, martin, lea, url } = await setup()
    await StaffRole.create({ personId: father.id, role: 'management', startsOn: '2020-01-01' })
    const browser = await signInAs(client, father.id)
    for (const isConfidential of [true, false]) {
      await martin.merge({ isContactConfidential: isConfidential }).save()
      const response = await browser.send('GET', url)
      const { guardians, record } = response.body().data
      const mother = guardians.find(({ id }: { id: string }) => id === martin.id)
      assert.deepInclude(mother, { postalAddress: null, phone: null, isContactHidden: true })
      assert.equal(record.isContactHidden, isConfidential)
      const own = guardians.find(({ id }: { id: string }) => id === father.id)
      assert.isFalse(own.isContactHidden)
    }
    await Guardianship.query().where({ guardianId: father.id, pupilId: lea.id }).delete()
    const { guardians } = await read(browser, url)
    assert.include(JSON.stringify(guardians), HOME.postalAddress)
  })

  test('stays hidden on the page of a half-sibling', async ({ client, assert }) => {
    const { father, martin, pupilOfMartin: halfSister, paul } = await setup()
    await StaffRole.create({ personId: father.id, role: 'management', startsOn: '2020-01-01' })
    await halfSister.merge(HOME).save()
    const link = { pupilId: halfSister.id, access: 'full' as const, from: '2026-09-01' }
    await new GuardianshipService().setAccess({ ...link, guardianId: martin.id })
    const other = await createPerson('Zoé', 'Tante')
    await other.merge({ phone: '+33639981111' }).save()
    await new GuardianshipService().setAccess({ ...link, guardianId: other.id })

    const browser = await signInAs(client, father.id)
    for (const { id } of [halfSister, paul]) {
      const response = await browser.send('GET', `/api/pupils/${id}`)
      response.assertStatus(200)
      for (const secret of Object.values(HOME)) assert.notInclude(response.text(), secret)
    }
    const { guardians } = await read(browser, `/api/pupils/${halfSister.id}`)
    assert.notInclude(JSON.stringify(guardians), other.phone!)

    await Guardianship.query().where('guardianId', father.id).update({
      startsOn: '2025-09-01',
      endsOn: '2025-09-02',
    })
    const later = await browser.send('GET', `/api/pupils/${halfSister.id}`)
    for (const secret of Object.values(HOME)) assert.notInclude(later.text(), secret)

    await martin.merge({ isContactConfidential: false }).save()
    await halfSister.merge({ isContactConfidential: true }).save()
    const flagged = await browser.send('GET', `/api/pupils/${halfSister.id}`)
    for (const secret of Object.values(HOME)) assert.notInclude(flagged.text(), secret)

    const colleague = await signInStaff(client, 'management')
    const seen = await read(colleague, `/api/pupils/${halfSister.id}`)
    assert.deepInclude(seen.record, HOME)
  })

  test('stays hidden before and after the link of the mother', async ({ client, assert }) => {
    const { father, martin, lea, url } = await setup()
    const browser = await signInAs(client, father.id)
    const link = Guardianship.query().where({ guardianId: martin.id, pupilId: lea.id })
    for (const dates of [
      { startsOn: '2026-10-05', endsOn: null },
      { startsOn: '2026-09-01', endsOn: '2026-09-30' },
    ]) {
      await link.clone().update(dates)
      const response = await browser.send('GET', url)
      response.assertStatus(200)
      for (const secret of Object.values(HOME)) assert.notInclude(response.text(), secret)
    }
  })
})
