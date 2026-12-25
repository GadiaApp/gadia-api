import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import SchoolYear from '#models/school_year'
import { createFamilies, addGuardian, signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { listAccesses } from '#tests/helpers/logs'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const START = '2026-09-01'
const END = '2027-08-31'
const TODAY = '2026-10-01'

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { person, browser } = await signInStaff(client, 'management')
  const spanish = await Group.findByOrFail('name', 'Espagnol 1')
  const classA = await Group.findByOrFail('name', '2de A')
  return { ...school, spanish, classA, manager: person, browser }
}

async function linksOf(pupilId: string) {
  const links = await Enrolment.query().where({ pupilId }).preload('group').orderBy('startsOn')
  return links.map(({ group, startsOn, endsOn }) => [group.name, startsOn, endsOn])
}

test.group('Enrolments', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('add pupils to a group, today by default', async ({ client, assert }) => {
    const { browser, spanish, lea, paul } = await setup(client)
    const url = `/api/groups/${spanish.id}/pupils`
    await dataOf(browser, 'POST', url, { pupilIds: [lea.id, paul.id] })
    assert.deepInclude(await linksOf(lea.id), ['Espagnol 1', TODAY, END])
    assert.deepInclude(await linksOf(paul.id), ['Espagnol 1', TODAY, END])
    assert.equal(await codeOf(browser, 'POST', url, { pupilIds: [lea.id] }), 'E_LINK_OVERLAP')
    const lines = await listAccesses()
    for (const { id } of [lea, paul]) {
      const line = lines.find(({ targetId }) => targetId === id)
      assert.containsSubset(line, { action: 'pupil.enrol', targetKind: 'pupil' })
    }
  })

  test('add everybody or nobody', async ({ client, assert }) => {
    const { browser, spanish, classA, lea, paul, marc } = await setup(client)
    const alone = await createPerson('Zoé', 'Seule')
    const url = `/api/groups/${spanish.id}/pupils`
    for (const { id } of [marc, alone, { id: randomUUID() }]) {
      const pupilIds = [lea.id, id]
      assert.equal(await codeOf(browser, 'POST', url, { pupilIds }), 'E_PERSON_NOT_FOUND')
    }
    const second = codeOf(browser, 'POST', `/api/groups/${classA.id}/pupils`, {
      pupilIds: [paul.id],
    })
    assert.equal(await second, 'E_LINK_OVERLAP')
    const late = { pupilIds: [lea.id], from: '2027-09-01' }
    assert.equal(await codeOf(browser, 'POST', url, late), 'E_LINK_DATES')
    assert.lengthOf(await Enrolment.query().where({ groupId: spanish.id }), 0)
  })

  test('prepare the next year from its first day', async ({ client, assert }) => {
    const { browser, lea } = await setup(client)
    const year = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }
    const { id: schoolYearId } = await SchoolYear.create(year)
    const next = await Group.create({ schoolYearId, kind: 'class', name: '1re B' })
    await dataOf(browser, 'POST', `/api/groups/${next.id}/pupils`, { pupilIds: [lea.id] })
    assert.deepEqual(await linksOf(lea.id), [
      ['2de B', START, END],
      ['1re B', year.startsOn, year.endsOn],
    ])
  })

  test('follow the levels of a limited role', async ({ client, assert }) => {
    const { classA, classB, classOfPaul, lea, paul } = await setup(client)
    const { browser } = await signInStaff(client, 'school_life', [classB.levelId!])
    const move = (fromId: string, toId: string, pupilId: string) =>
      codeOf(browser, 'POST', '/api/class-changes', { fromId, toId, pupilIds: [pupilId] })
    assert.equal(await move(classB.id, classOfPaul.id, lea.id), 'E_GROUP_NOT_FOUND')
    assert.equal(await move(classOfPaul.id, classA.id, paul.id), 'E_GROUP_NOT_FOUND')
    const url = `/api/groups/${classA.id}/pupils`
    assert.equal(await codeOf(browser, 'POST', url, { pupilIds: [paul.id] }), 'E_PERSON_NOT_FOUND')
    assert.isNull(await move(classB.id, classA.id, lea.id))
  })

  test('are closed to the teachers and the administrator', async ({ client, assert }) => {
    const { martin, classA, classB, lea } = await setup(client)
    const { browser: admin } = await signInStaff(client, 'admin')
    const body = { pupilIds: [lea.id] }
    for (const browser of [admin, await signInAs(client, martin.id)]) {
      const codes = [
        await codeOf(browser, 'POST', `/api/groups/${classA.id}/pupils`, body),
        await codeOf(browser, 'POST', `/api/groups/${classB.id}/pupils/remove`, body),
        await codeOf(browser, 'POST', '/api/class-changes', body),
      ]
      assert.deepEqual(new Set(codes), new Set(['E_RIGHT_MISSING']))
    }
  })

  test('never last longer than a loan', async ({ client, assert }) => {
    const { manager, martin, classA, classB, classOfPaul, paul, pupilOfMartin } =
      await setup(client)
    const { person, browser: cpe } = await signInStaff(client, 'school_life', [classB.levelId!])
    for (const { id } of [martin, person]) await lendRights(manager.id, id, 'pupil.enrol')
    const teacher = await signInAs(client, martin.id)
    const body = { fromId: classOfPaul.id, toId: classB.id, pupilIds: [paul.id] }
    for (const browser of [teacher, cpe]) {
      assert.equal(await codeOf(browser, 'POST', '/api/class-changes', body), 'E_LASTING_GAIN')
    }
    const url = `/api/groups/${classB.id}/pupils`
    const pupilIds = [paul.id]
    assert.equal(await codeOf(teacher, 'POST', url, { pupilIds }), 'E_LASTING_GAIN')
    const refused = await listAccesses()
    assert.lengthOf(
      refused.filter(({ isRefused, targetId }) => isRefused && targetId === classB.id),
      3
    )

    const away = { fromId: classB.id, toId: classA.id, pupilIds: [pupilOfMartin.id] }
    assert.isNull(await codeOf(teacher, 'POST', '/api/class-changes', away))
    const lines = await listAccesses()
    const done = lines.filter(({ isRefused, personId }) => !isRefused && personId === martin.id)
    assert.sameDeepMembers(
      done.map(({ targetId, lentBy }) => [targetId, lentBy]),
      [
        [pupilOfMartin.id, manager.id],
        [classA.id, manager.id],
      ]
    )
  })

  test('follow each other without blocking the server', async ({ client, assert }) => {
    const { browser, spanish, lea } = await setup(client)
    const url = `/api/groups/${spanish.id}/pupils`
    const send = () => codeOf(browser, 'POST', url, { pupilIds: [lea.id] })
    const codes = await Promise.all(Array.from({ length: 15 }, send))
    assert.lengthOf(
      codes.filter((code) => code === null),
      1
    )
    assert.lengthOf(
      codes.filter((code) => code === 'E_LINK_OVERLAP'),
      14
    )
  }).timeout(10_000)

  test('leave the own children to a colleague', async ({ client, assert }) => {
    const { browser, manager, classA, classB, lea } = await setup(client)
    await addGuardian(manager, lea)
    const body = { fromId: classB.id, toId: classA.id, pupilIds: [lea.id] }
    assert.equal(await codeOf(browser, 'POST', '/api/class-changes', body), 'E_OWN_FAMILY')
    const url = `/api/groups/${classB.id}/pupils/remove`
    assert.equal(await codeOf(browser, 'POST', url, { pupilIds: [lea.id] }), 'E_OWN_FAMILY')
  })

  test('move to another class, and back as if nothing happened', async ({ client, assert }) => {
    const { browser, classA, classB, lea, pupilOfMartin } = await setup(client)
    const pupilIds = [lea.id, pupilOfMartin.id]
    const move = (fromId: string, toId: string, on?: string) =>
      codeOf(browser, 'POST', '/api/class-changes', { fromId, toId, pupilIds, on })
    for (const on of [undefined, '2027-01-11', START]) {
      const day = on ?? TODAY
      const before = await linksOf(lea.id)
      assert.isNull(await move(classB.id, classA.id, on))
      const during = await linksOf(lea.id)
      assert.deepEqual(during.at(-1), ['2de A', day, END])
      assert.isNull(await move(classA.id, classB.id, on))
      assert.deepEqual(await linksOf(lea.id), before)
    }
  })

  test('refuse a move that somebody else has made', async ({ client, assert }) => {
    const { browser, classA, classB, spanish, lea } = await setup(client)
    const body = { fromId: classB.id, toId: classA.id, pupilIds: [lea.id] }
    assert.isNull(await codeOf(browser, 'POST', '/api/class-changes', body))
    assert.equal(await codeOf(browser, 'POST', '/api/class-changes', body), 'E_CHANGED_MEANWHILE')
    const wrong = { fromId: classA.id, toId: spanish.id, pupilIds: [lea.id] }
    assert.equal(await codeOf(browser, 'POST', '/api/class-changes', wrong), 'E_GROUP_NOT_FOUND')
    const same = { fromId: classA.id, toId: classA.id, pupilIds: [lea.id] }
    assert.equal(await codeOf(browser, 'POST', '/api/class-changes', same), 'E_LINK_OVERLAP')
  })

  test('stop at once, or on a day', async ({ client, assert }) => {
    const { browser, classB, spanish, lea, paul } = await setup(client)
    const url = `/api/groups/${spanish.id}/pupils`
    await dataOf(browser, 'POST', url, { pupilIds: [lea.id] })
    await dataOf(browser, 'POST', url, { pupilIds: [paul.id], from: START })
    await dataOf(browser, 'POST', `${url}/remove`, { pupilIds: [lea.id, paul.id] })
    assert.deepEqual(await linksOf(lea.id), [['2de B', START, END]])
    assert.deepInclude(await linksOf(paul.id), ['Espagnol 1', START, '2026-09-30'])
    const again = codeOf(browser, 'POST', `${url}/remove`, { pupilIds: [lea.id] })
    assert.equal(await again, 'E_CHANGED_MEANWHILE')

    const leave = `/api/groups/${classB.id}/pupils/remove`
    await dataOf(browser, 'POST', leave, { pupilIds: [lea.id], on: '2026-12-18' })
    assert.deepEqual(await linksOf(lea.id), [['2de B', START, '2026-12-18']])
  })

  test('keep the only link of a pupil', async ({ client, assert }) => {
    const { browser, classB, lea } = await setup(client)
    await Enrolment.query().where({ pupilId: lea.id }).update({ startsOn: TODAY })
    const url = `/api/groups/${classB.id}/pupils/remove`
    assert.equal(await codeOf(browser, 'POST', url, { pupilIds: [lea.id] }), 'E_LAST_ENROLMENT')
    assert.isNull(await codeOf(browser, 'POST', url, { pupilIds: [lea.id], on: TODAY }))
  })

  test('never change in a year that is over', async ({ client, assert }) => {
    const { browser, lea, classA } = await setup(client)
    const year = { name: '2025-2026', startsOn: '2025-09-01', endsOn: '2026-08-31' }
    const { id: schoolYearId } = await SchoolYear.create(year)
    const old = await Group.create({ schoolYearId, kind: 'class', name: '3e A' })
    const pupilIds = [lea.id]
    const codes = [
      await codeOf(browser, 'POST', `/api/groups/${old.id}/pupils`, { pupilIds }),
      await codeOf(browser, 'POST', `/api/groups/${old.id}/pupils/remove`, { pupilIds }),
      await codeOf(browser, 'POST', '/api/class-changes', {
        fromId: old.id,
        toId: classA.id,
        pupilIds,
      }),
    ]
    assert.deepEqual(new Set(codes), new Set(['E_YEAR_OVER']))
  })
})
