import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import testUtils from '@adonisjs/core/services/test_utils'
import DataAccess from '#models/data_access'
import Incident from '#models/incident'
import Measure from '#models/measure'
import type { TestBrowser } from '#tests/helpers/browser'
import { signInStaff } from '#tests/helpers/family'
import { FAMILY_RECORD, openRecords } from '#tests/helpers/pupil_records'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { separateLevels } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'
import StaffRole from '#models/staff_role'

const URL = '/api/incidents'
const idOf = (response: { body(): any }) => response.body().data.id as string

test.group('Incidents', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('go from a teacher to the school life, and come back with an answer', async ({
    client,
    assert,
  }) => {
    const day = await openRecords(client)
    const { nina, teacher, schoolLife, report } = day
    const id = idOf(await report([[nina.id, 'author']]))
    const { incidents, ownFamilyCount } = await dataOf(schoolLife, 'GET', URL)
    assert.equal(ownFamilyCount, 0)
    assert.lengthOf(incidents, 1)
    assert.deepInclude(incidents[0], { id, state: 'open', facts: 'Une bagarre', minute: 485 })
    assert.deepInclude(incidents[0].people[0], { firstName: 'Nina', part: 'author' })

    const values = { version: 1, state: 'handled', notes: 'SECRET', answer: 'Vu avec la famille' }
    assert.isNull(await codeOf(schoolLife, 'PUT', `${URL}/${id}`, values))
    assert.equal(await codeOf(schoolLife, 'PUT', `${URL}/${id}`, values), 'E_CHANGED_MEANWHILE')
    const mine = await dataOf(teacher, 'GET', '/api/records/mine')
    assert.deepInclude(mine.incidents[0], { state: 'handled', answer: 'Vu avec la famille' })
    assert.notInclude(JSON.stringify(mine), 'SECRET')
    const shown = await dataOf(schoolLife, 'GET', `${URL}/${id}`)
    assert.equal(shown.notes, 'SECRET')
    assert.lengthOf(await DataAccess.query().where({ targetKind: 'incident', targetId: id }), 3)
  })

  test('are only read by those who handle them', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { nina, teacher, mother, pupil, watcher, report } = day
    const id = idOf(await report([[nina.id, 'author']]))
    const admin = await signInStaff(client, 'admin')
    for (const browser of [teacher, mother, pupil, watcher.browser, admin.browser])
      for (const url of [URL, `${URL}/${id}`, `/api/pupils/${nina.id}/record`])
        assert.equal(await codeOf(browser, 'GET', url), 'E_RIGHT_MISSING')
    for (const browser of [mother, pupil, admin.browser]) {
      const refused = await report([[nina.id, 'author']], {}, browser)
      assert.equal(refused.status(), 403)
    }
    const seen = await dataOf(mother, 'GET', FAMILY_RECORD)
    assert.notInclude(JSON.stringify(seen), 'bagarre')
  })

  test('only concern the pupils whom a teacher has', async ({ client, assert }) => {
    const { classmateOfPaul, nina, report, kind } = await openRecords(client)
    const codeFrom = async (people: [string, string][], values: object = {}) => {
      const response = await report(people, values)
      return response.body().error?.code ?? null
    }
    assert.equal(await codeFrom([[classmateOfPaul.id, 'author']]), 'E_PUPIL_NOT_FOUND')
    assert.equal(
      await codeFrom([
        [nina.id, 'author'],
        [classmateOfPaul.id, 'victim'],
      ]),
      'E_PUPIL_NOT_FOUND'
    )
    assert.equal(
      await codeFrom([[nina.id, 'author']], { happenedOn: '2026-10-06' }),
      'E_LINK_DATES'
    )
    await kind.merge({ withdrawnAt: DateTime.now() }).save()
    assert.equal(await codeFrom([[nina.id, 'author']]), 'E_INCIDENT_KIND')
    assert.lengthOf(await Incident.all(), 0)
  })

  test('of a family are handled by a colleague', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { martin, lea, nina, report, schoolLife } = day
    const id = idOf(
      await report(
        [
          [lea.id, 'author'],
          [nina.id, 'victim'],
        ],
        {},
        schoolLife
      )
    )
    await StaffRole.create({ personId: martin.id, role: 'school_life', startsOn: '2026-09-01' })
    const mother = await signInAs(client, martin.id)
    const { incidents, ownFamilyCount } = await dataOf(mother, 'GET', URL)
    assert.isEmpty(incidents)
    assert.equal(ownFamilyCount, 1)
    const refusals = [
      await codeOf(mother, 'GET', `${URL}/${id}`),
      await codeOf(mother, 'PUT', `${URL}/${id}`, { version: 1, state: 'handled' }),
      await codeOf(mother, 'GET', `/api/pupils/${lea.id}/record`),
    ]
    assert.deepEqual(refusals, ['E_OWN_FAMILY', 'E_OWN_FAMILY', 'E_OWN_FAMILY'])
  })

  test('are read by the school life of one of the levels', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { nina, paul, classmateOfPaul, report, schoolLife } = day
    const { second, first } = await separateLevels(day as any)
    const both = idOf(
      await report(
        [
          [nina.id, 'author'],
          [paul.id, 'victim'],
        ],
        {},
        schoolLife
      )
    )
    const other = idOf(await report([[classmateOfPaul.id, 'author']], {}, schoolLife))
    const nobody = idOf(await report([], {}, schoolLife))
    const listed = async (browser: TestBrowser) => {
      const { incidents } = await dataOf(browser, 'GET', URL)
      return incidents.map(({ id }: any) => id)
    }
    const ofSecond = await signInStaff(client, 'school_life', [second.id])
    const ofFirst = await signInStaff(client, 'school_life', [first.id])
    assert.sameMembers(await listed(ofSecond.browser), [both])
    assert.sameMembers(await listed(ofFirst.browser), [both, other])
    assert.sameMembers(await listed(schoolLife), [both, other, nobody])
    for (const id of [other, nobody, randomUUID()])
      assert.equal(await codeOf(ofSecond.browser, 'GET', `${URL}/${id}`), 'E_INCIDENT_NOT_FOUND')
  })

  test('never let a family read the name of another pupil', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { nina, paul, report, punish, prepare, schoolLife, act } = day
    const id = idOf(await report([[nina.id, 'author']], {}, schoolLife))
    const given = { incidentId: id, reason: 'A frappé Paul' }
    assert.isNull(await punish(given, schoolLife))
    const people = [
      { pupilId: nina.id, part: 'author' },
      { pupilId: paul.id, part: 'victim' },
    ]
    const change = { version: 1, people }
    assert.equal(await codeOf(schoolLife, 'PUT', `${URL}/${id}`, change), 'E_NAMES_PUPIL')
    await Measure.query().delete()
    assert.isNull(await codeOf(schoolLife, 'PUT', `${URL}/${id}`, change))

    assert.equal(await punish(given, schoolLife), 'E_NAMES_PUPIL')
    assert.equal(await prepare(given), 'E_NAMES_PUPIL')
    const task = { incidentId: id, task: 'Écrire une lettre à Paul' }
    assert.equal(await punish(task, schoolLife), 'E_NAMES_PUPIL')
    assert.isNull(await punish({ incidentId: id }, schoolLife))
    const change2 = { type: 'work', reason: 'Dispute avec paul martin' }
    assert.equal(await act('', change2, schoolLife, 'PUT'), 'E_NAMES_PUPIL')
  })

  test('only lead to a measure for somebody who was there', async ({ client, assert }) => {
    const { nina, paul, lea, report, punish, teacher, schoolLife } = await openRecords(client)
    const id = idOf(await report([[paul.id, 'author']], {}, schoolLife))
    assert.equal(
      await punish({ incidentId: id, pupilId: nina.id }, schoolLife),
      'E_INCIDENT_NOT_FOUND'
    )
    const theirs = idOf(await report([[nina.id, 'author']], {}, schoolLife))
    assert.equal(await punish({ incidentId: theirs }, teacher), 'E_INCIDENT_NOT_FOUND')
    const own = idOf(await report([[lea.id, 'author']], {}, teacher))
    assert.isNull(await punish({ incidentId: own, pupilId: lea.id }, teacher))
  })
})

test.group('Incidents | settings', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('belong to the management', async ({ client, assert }) => {
    const { manager, teacher, kind } = await openRecords(client)
    assert.isNull(await codeOf(manager, 'POST', '/api/incident-kinds', { name: 'Insolence' }))
    assert.equal(
      await codeOf(manager, 'POST', '/api/incident-kinds', { name: 'insolence' }),
      'E_NAME_TAKEN'
    )
    const url = `/api/incident-kinds/${kind.id}`
    assert.isNull(await codeOf(manager, 'PATCH', url, { isWithdrawn: true }))
    assert.isNull(await codeOf(manager, 'PUT', '/api/record-settings', { publicationMinute: null }))
    assert.isNotNull(
      await codeOf(manager, 'PUT', '/api/record-settings', { publicationMinute: 1300 })
    )
    const settings = await dataOf(teacher, 'GET', '/api/record-settings')
    assert.isNull(settings.publicationMinute)
    assert.deepEqual(
      settings.kinds.map(({ name, isWithdrawn }: any) => [name, isWithdrawn]),
      [
        ['Violence', true],
        ['Insolence', false],
      ]
    )
    assert.equal(await codeOf(teacher, 'PATCH', url, { name: 'Autre' }), 'E_RIGHT_MISSING')
  })
})
