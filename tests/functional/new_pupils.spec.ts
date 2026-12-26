import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const TODAY = '2026-10-01'
const END = '2027-08-31'
const ZOE = { firstName: 'Zoé', lastName: 'Quillivic', birthDate: '2011-04-12' }
const NUMBER = '1234567890A'

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { person: manager, browser } = await signInStaff(client, 'management')
  const classA = await Group.findByOrFail('name', '2de A')
  const urlOf = (group: { id: string }) => `/api/groups/${group.id}/new-pupils`
  return { ...school, manager, browser, classA, urlOf, url: urlOf(classA) }
}

const countPeople = async () => {
  const people = await Person.all()
  return people.length
}

test.group('New pupils', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('join a class with their record', async ({ client, assert }) => {
    const { browser, url, classA } = await setup(client)
    const person = {
      ...ZOE,
      nationalNumber: NUMBER.toLowerCase(),
      birthPlace: 'Lyon',
      phone: '06 00 00 00 00',
    }
    const { id, namesakes } = await dataOf(browser, 'POST', url, { person })
    assert.deepEqual(namesakes, [])
    const pupil = await Person.findOrFail(id)
    assert.containsSubset(pupil.$attributes, { ...person, nationalNumber: NUMBER })
    const links = await Enrolment.query().where({ pupilId: id })
    assert.deepEqual(
      links.map(({ groupId, startsOn, endsOn }) => [groupId, startsOn, endsOn]),
      [[classA.id, TODAY, END]]
    )
    const lines = await listAccesses()
    const own = lines.filter(({ targetId }) => targetId === id)
    assert.sameDeepMembers(
      own.map(({ action, targetKind, isRefused }) => [action, targetKind, isRefused]),
      [
        ['pupil.enrol', 'pupil', false],
        ['person.update', 'pupil', false],
      ]
    )
  })

  test('are not created while somebody looks like them', async ({ client, assert }) => {
    const { browser, url } = await setup(client)
    const { id: first } = await dataOf(browser, 'POST', url, { person: ZOE })
    const before = await countPeople()
    const alike = [
      ZOE,
      { ...ZOE, birthDate: '2011-05-13' },
      { ...ZOE, firstName: 'ZOE' },
      { ...ZOE, firstName: 'Zoé-Lou' },
      { ...ZOE, lastName: 'Durand', usageName: 'Quillivic' },
    ]
    for (const person of alike) {
      const { id, namesakes } = await dataOf(browser, 'POST', url, { person })
      assert.isNull(id)
      assert.deepEqual(namesakes, [
        { id: first, ...ZOE, className: '2de A', leftOn: null, hasSameNumber: false },
      ])
    }
    assert.equal(await countPeople(), before)

    const other = { person: { ...ZOE, birthDate: '2011-05-13' }, notThese: [first] }
    const { id: second } = await dataOf(browser, 'POST', url, other)
    assert.isString(second)
    const again = await dataOf(browser, 'POST', url, other)
    assert.deepEqual(
      again.namesakes.map(({ id }: { id: string }) => id),
      [second]
    )
  })

  test('are found among those who left', async ({ client, assert }) => {
    const { browser, url } = await setup(client)
    const { id: first } = await dataOf(browser, 'POST', url, { person: ZOE })
    await Enrolment.query()
      .where({ pupilId: first })
      .update({ startsOn: '2026-09-01', endsOn: '2026-09-20' })
    const { namesakes } = await dataOf(browser, 'POST', url, { person: ZOE })
    assert.containsSubset(namesakes, [{ id: first, className: '2de A', leftOn: '2026-09-20' }])
  })

  test('never share a national number', async ({ client, assert }) => {
    const { browser, url } = await setup(client)
    const { id: first } = await dataOf(browser, 'POST', url, {
      person: { ...ZOE, nationalNumber: NUMBER },
    })
    const person = { firstName: 'Tom', lastName: 'Autre', birthDate: '2010-01-02' }
    const same = { ...person, nationalNumber: NUMBER }
    const { id, namesakes } = await dataOf(browser, 'POST', url, { person: same })
    assert.isNull(id)
    assert.containsSubset(namesakes, [{ id: first, hasSameNumber: true }])
    assert.equal(
      await codeOf(browser, 'POST', url, { person: same, notThese: [first] }),
      'E_NATIONAL_NUMBER_TAKEN'
    )
  })

  test('follow the levels of a limited role, without telling who is elsewhere', async ({
    client,
    assert,
  }) => {
    const { browser, classB, classOfPaul, urlOf } = await setup(client)
    await dataOf(browser, 'POST', urlOf(classOfPaul), { person: ZOE })
    const { browser: limited } = await signInStaff(client, 'school_life', [classB.levelId!])
    const refused = await codeOf(limited, 'POST', urlOf(classOfPaul), { person: ZOE })
    assert.equal(refused, 'E_GROUP_NOT_FOUND')
    const url = urlOf(classB)
    assert.equal(await codeOf(limited, 'POST', url, { person: ZOE }), 'E_PUPIL_ELSEWHERE')
    const { browser: whole } = await signInStaff(client, 'school_life')
    const other = { person: { ...ZOE, firstName: 'Zoé-Lou' } }
    const seen = await dataOf(whole, 'POST', url, other)
    assert.lengthOf(seen.namesakes, 1)
    const { id, namesakes } = await dataOf(limited, 'POST', url, other)
    assert.isString(id)
    assert.deepEqual(namesakes, [])
  })

  test('never help to guess a birth date', async ({ client, assert }) => {
    const { browser, classB, classOfPaul, urlOf } = await setup(client)
    await dataOf(browser, 'POST', urlOf(classOfPaul), { person: ZOE })
    const { browser: limited } = await signInStaff(client, 'school_life', [classB.levelId!])
    const guess = (birthDate: string, from?: string) =>
      codeOf(limited, 'POST', urlOf(classB), { person: { ...ZOE, birthDate }, from })
    for (const birthDate of [ZOE.birthDate, '2011-05-13']) {
      assert.equal(await guess(birthDate), 'E_PUPIL_ELSEWHERE')
      assert.equal(await guess(birthDate, '2027-09-01'), 'E_LINK_DATES')
    }
  })

  test('hide the pupils whose record is out of reach', async ({ client, assert }) => {
    const { manager, martin, classA, classOfPaul, urlOf } = await setup(client)
    const { browser } = await signInStaff(client, 'management')
    await dataOf(browser, 'POST', urlOf(classOfPaul), { person: ZOE })
    for (const action of ['pupil.enrol', 'person.update'] as const) {
      await lendRights(manager.id, martin.id, action)
    }
    const teacher = await signInAs(client, martin.id)
    const url = urlOf(classA)
    assert.equal(await codeOf(teacher, 'POST', url, { person: ZOE }), 'E_PUPIL_ELSEWHERE')
    const close = { person: { ...ZOE, firstName: 'Zoé-Lou' } }
    const { id, namesakes } = await dataOf(teacher, 'POST', url, close)
    assert.isString(id)
    assert.deepEqual(namesakes, [])
  })

  test('ask for both rights, and never outlast a loan', async ({ client, assert }) => {
    const { manager, martin, classB, urlOf, url } = await setup(client)
    const { browser: admin } = await signInStaff(client, 'admin')
    assert.equal(await codeOf(admin, 'POST', url, { person: ZOE }), 'E_RIGHT_MISSING')
    await lendRights(manager.id, martin.id, 'pupil.enrol')
    const teacher = await signInAs(client, martin.id)
    assert.equal(await codeOf(teacher, 'POST', url, { person: ZOE }), 'E_RIGHT_MISSING')
    await lendRights(manager.id, martin.id, 'person.update')
    assert.equal(await codeOf(teacher, 'POST', urlOf(classB), { person: ZOE }), 'E_LASTING_GAIN')
    assert.isNull(await codeOf(teacher, 'POST', url, { person: ZOE }))
  })

  test('need a class of a year that is not over, and a birth date', async ({ client, assert }) => {
    const { browser, url, urlOf } = await setup(client)
    const spanish = await Group.findByOrFail('name', 'Espagnol 1')
    const former = { name: '2024-2025', startsOn: '2024-09-01', endsOn: '2025-08-31' }
    const { id: schoolYearId } = await SchoolYear.create(former)
    const old = await Group.create({ schoolYearId, kind: 'class', name: '2de Z' })
    const body = { person: ZOE }
    assert.equal(await codeOf(browser, 'POST', urlOf(spanish), body), 'E_GROUP_NOT_FOUND')
    assert.equal(await codeOf(browser, 'POST', urlOf(old), body), 'E_YEAR_OVER')
    const late = { person: ZOE, from: '2027-09-01' }
    assert.equal(await codeOf(browser, 'POST', url, late), 'E_LINK_DATES')
    const today = { person: { ...ZOE, birthDate: TODAY } }
    assert.equal(await codeOf(browser, 'POST', url, today), 'E_BIRTH_DATE_INVALID')
    const unborn = { firstName: ZOE.firstName, lastName: ZOE.lastName }
    assert.isNotNull(await codeOf(browser, 'POST', url, { person: unborn }))
  })

  test('are created once when two people add them together', async ({ client, assert }) => {
    const { browser, url } = await setup(client)
    const answers = await Promise.all(
      [1, 2].map(() => dataOf(browser, 'POST', url, { person: ZOE }))
    )
    assert.lengthOf(
      answers.filter(({ id }) => id !== null),
      1
    )
  })
})
