import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Group from '#models/group'
import SchoolYear from '#models/school_year'
import type { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { onSchoolDay } from '#tests/helpers/school_day'

const YEAR = { name: '2026-2027', startsOn: '2026-09-01', endsOn: '2027-08-31' }
const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }
const TERMS = [
  { name: 'Trimestre 1', startsOn: '2026-09-01', endsOn: '2026-11-27' },
  { name: 'Trimestre 2', startsOn: '2026-11-30', endsOn: '2027-03-05' },
  { name: 'Trimestre 3', startsOn: '2027-03-08', endsOn: '2027-07-02' },
]

async function send(
  browser: TestBrowser,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  body?: object
) {
  const response = await browser.send(method, `/api/${url}`, body)
  return { status: response.status(), ...response.body() }
}

type Request = Parameters<typeof send>

async function codeOf(...request: Request): Promise<string | null> {
  const { error } = await send(...request)
  return error?.code ?? null
}

async function statusOf(...request: Request): Promise<number> {
  const { status } = await send(...request)
  return status
}

async function dataOf(...request: Request) {
  const { data } = await send(...request)
  return data
}

async function signInManager(client: ApiClient) {
  const { browser } = await signInStaff(client, 'management')
  return browser
}

async function startYear(client: ApiClient) {
  const browser = await signInManager(client)
  const { data: year } = await send(browser, 'POST', 'years', YEAR)
  const { data: level } = await send(browser, 'POST', 'levels', { name: 'Seconde' })
  const show = async () => await dataOf(browser, 'GET', `years/${year.id}`)
  return { browser, yearId: year.id as string, levelId: level.id as string, show }
}

test.group('School years', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('say which one is over, current or to come', async ({ client, assert }) => {
    const { browser, yearId } = await startYear(client)
    await SchoolYear.create({ name: '2025-2026', startsOn: '2025-09-01', endsOn: '2026-08-31' })
    await send(browser, 'POST', 'years', NEXT)
    const { data } = await send(browser, 'GET', 'years')
    assert.deepEqual(
      data.map(({ name, state }: any) => [name, state]),
      [
        ['2027-2028', 'upcoming'],
        ['2026-2027', 'current'],
        ['2025-2026', 'over'],
      ]
    )
    assert.deepEqual(data[1], { id: yearId, ...YEAR, state: 'current' })
  })

  test('refuse to cross, to be over or to last too long', async ({ client, assert }) => {
    const { browser } = await startYear(client)
    const code = async (body: object) => await codeOf(browser, 'POST', 'years', body)
    assert.equal(await code({ ...NEXT, startsOn: '2027-08-31' }), 'E_YEARS_OVERLAP')
    assert.equal(await code({ ...NEXT, name: '2026-2027' }), 'E_NAME_TAKEN')
    assert.equal(
      await code({ name: 'Old', startsOn: '2025-09-01', endsOn: '2026-08-31' }),
      'E_YEAR_OVER'
    )
    assert.equal(await code({ ...NEXT, endsOn: '2027-08-01' }), 'E_INVALID_PERIOD')
    assert.equal(await code({ ...NEXT, endsOn: '2029-08-31' }), 'E_INVALID_PERIOD')
    assert.equal(await code({ ...NEXT, startsOn: '2027-02-30' }), 'VALIDATION_ERROR')
  })

  test('are never changed once they are over', async ({ client, assert }) => {
    const browser = await signInManager(client)
    const old = await SchoolYear.create({
      name: '2025-2026',
      startsOn: '2025-09-01',
      endsOn: '2026-08-31',
    })
    const plan = await old.related('termPlans').create({ name: 'Trimestres' })
    const closure = await old
      .related('closures')
      .create({ name: 'Noël', kind: 'holidays', startsOn: '2025-12-20', endsOn: '2026-01-04' })
    const period = { name: 'X', kind: 'bridge', startsOn: '2026-01-05', endsOn: '2026-01-06' }
    const content = { name: 'X', levelIds: [], terms: [period] }
    const answers = [
      await send(browser, 'PATCH', `years/${old.id}`, { endsOn: '2026-08-30' }),
      await send(browser, 'DELETE', `years/${old.id}`),
      await send(browser, 'POST', `years/${old.id}/term-plans`, content),
      await send(browser, 'PUT', `term-plans/${plan.id}`, { ...content, version: 1 }),
      await send(browser, 'DELETE', `term-plans/${plan.id}`),
      await send(browser, 'POST', `years/${old.id}/closures`, period),
      await send(browser, 'PATCH', `closures/${closure.id}`, { name: 'X' }),
      await send(browser, 'DELETE', `closures/${closure.id}`),
    ]
    for (const { status, error } of answers) {
      assert.equal(error?.code, 'E_YEAR_OVER')
      assert.equal(status, 409)
    }
    const { data } = await send(browser, 'GET', `years/${old.id}`)
    assert.equal(data.termPlans[0].name, 'Trimestres')
    assert.equal(data.closures[0].name, 'Noël')
  })

  test('cannot be ended in the past', async ({ client, assert }) => {
    const { browser, yearId } = await startYear(client)
    const early = await send(browser, 'PATCH', `years/${yearId}`, { endsOn: '2026-09-30' })
    assert.equal(early.error.code, 'E_YEAR_OVER')
    const today = await send(browser, 'PATCH', `years/${yearId}`, { endsOn: '2026-10-01' })
    assert.equal(today.status, 200)
  })

  test('leave with their calendar, unless a class uses them', async ({ client, assert }) => {
    const { browser, yearId } = await startYear(client)
    const content = { name: 'Trimestres', levelIds: [], terms: TERMS }
    await send(browser, 'POST', `years/${yearId}/term-plans`, content)
    const rest = { startsOn: '2026-12-19', endsOn: '2027-01-03' }
    const closure = { name: 'Noël', kind: 'holidays', ...rest }
    await send(browser, 'POST', `years/${yearId}/closures`, closure)
    const used = await Group.create({ schoolYearId: yearId, kind: 'class', name: '2de A' })
    const refused = await send(browser, 'DELETE', `years/${yearId}`)
    assert.equal(refused.error.code, 'E_IN_USE')
    const { termPlans, closures } = await dataOf(browser, 'GET', `years/${yearId}`)
    assert.lengthOf(closures, 1)
    assert.lengthOf(termPlans, 1)

    await used.delete()
    assert.equal(await statusOf(browser, 'DELETE', `years/${yearId}`), 200)
    assert.equal(await statusOf(browser, 'GET', `years/${yearId}`), 404)
  })

  test('can be renamed once classes use them', async ({ client, assert }) => {
    const { classB } = await createFamilies()
    const browser = await signInManager(client)
    const { data } = await send(browser, 'GET', `years/${classB.schoolYearId}`)
    assert.equal(data.state, 'current')
    const renamed = await send(browser, 'PATCH', `years/${data.id}`, { name: 'Année 2026' })
    assert.equal(renamed.status, 200)
  })
})

test.group('Term plans', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are followed by some levels, and a level leaves its former plan', async ({
    client,
    assert,
  }) => {
    const { browser, yearId, levelId, show } = await startYear(client)
    const { data: last } = await send(browser, 'POST', 'levels', { name: 'Terminale' })
    const plans = `years/${yearId}/term-plans`
    const first = { name: 'Trimestres', levelIds: [levelId], terms: TERMS.toReversed() }
    assert.equal(await statusOf(browser, 'POST', plans, first), 200)
    const second = { name: 'Semestres', levelIds: [last.id], terms: [TERMS[0]] }
    assert.equal(await statusOf(browser, 'POST', plans, second), 200)
    assert.equal(await codeOf(browser, 'POST', plans, second), 'E_NAME_TAKEN')

    const { termPlans } = await show()
    assert.deepEqual(
      termPlans.map(({ name, levelIds, version }: any) => ({ name, levelIds, version })),
      [
        { name: 'Semestres', levelIds: [last.id], version: 1 },
        { name: 'Trimestres', levelIds: [levelId], version: 1 },
      ]
    )
    assert.deepEqual(
      termPlans[1].terms.map(({ id: _id, ...term }: any) => term),
      TERMS
    )

    const [semesters, terms] = termPlans
    const taking = { ...semesters, levelIds: [last.id, levelId] }
    assert.equal(await statusOf(browser, 'PUT', `term-plans/${semesters.id}`, taking), 200)
    const { termPlans: after } = await show()
    assert.sameMembers(after[0].levelIds, [last.id, levelId])
    assert.deepInclude(after[1], { levelIds: [], version: 2 })
    assert.equal(
      await codeOf(browser, 'PUT', `term-plans/${terms.id}`, terms),
      'E_CHANGED_MEANWHILE'
    )
  })

  test('leave the plans of another year alone', async ({ client, assert }) => {
    const { browser, yearId, levelId, show } = await startYear(client)
    const { data: next } = await send(browser, 'POST', 'years', NEXT)
    const plan = { name: 'Trimestres', levelIds: [levelId], terms: TERMS }
    await send(browser, 'POST', `years/${yearId}/term-plans`, plan)
    const [term] = TERMS
    const moved = [{ ...term, startsOn: '2027-09-01', endsOn: '2027-11-26' }]
    const later = { ...plan, terms: moved }
    assert.equal(await statusOf(browser, 'POST', `years/${next.id}/term-plans`, later), 200)
    const { termPlans } = await show()
    assert.deepInclude(termPlans[0], { levelIds: [levelId], version: 1 })
  })

  test('keep their terms when the days move', async ({ client, assert }) => {
    const { browser, yearId, show } = await startYear(client)
    const content = { name: 'Trimestres', levelIds: [], terms: TERMS }
    const { data } = await send(browser, 'POST', `years/${yearId}/term-plans`, content)
    const {
      termPlans: [plan],
    } = await show()
    const [one, two, three] = plan.terms
    const moved = [
      { ...one, endsOn: '2026-12-04' },
      { ...two, startsOn: '2026-12-07' },
      { name: 'Trimestre 3', startsOn: three.startsOn, endsOn: three.endsOn },
    ]
    const change = { version: 1, name: 'Trois trimestres', levelIds: [], terms: moved }
    assert.equal(await statusOf(browser, 'PUT', `term-plans/${data.id}`, change), 200)
    const {
      termPlans: [after],
    } = await show()
    assert.deepInclude(after, { name: 'Trois trimestres', version: 2 })
    assert.deepEqual(after.terms.slice(0, 2), moved.slice(0, 2))
    assert.notEqual(after.terms[2].id, three.id)
    assert.lengthOf(after.terms, 3)
  })

  test('refuse a change made from a former version', async ({ client, assert }) => {
    const { browser, yearId, show } = await startYear(client)
    const content = { name: 'Trimestres', levelIds: [], terms: TERMS }
    const { data } = await send(browser, 'POST', `years/${yearId}/term-plans`, content)
    const {
      termPlans: [plan],
    } = await show()
    const change = { version: 1, levelIds: [], terms: plan.terms }
    const answers = await Promise.all(
      ['A', 'B'].map((name) => send(browser, 'PUT', `term-plans/${data.id}`, { ...change, name }))
    )
    assert.sameMembers(
      answers.map(({ status }) => status),
      [200, 409]
    )
    const late = answers.find(({ status }) => status === 409)!
    assert.equal(late.error.code, 'E_CHANGED_MEANWHILE')
  })

  test('refuse terms that cross, leave the year or are not theirs', async ({ client, assert }) => {
    const { browser, yearId, show } = await startYear(client)
    const plans = `years/${yearId}/term-plans`
    const code = async (terms: object[]) =>
      await codeOf(browser, 'POST', plans, { name: 'X', levelIds: [], terms })
    const crossing = { ...TERMS[1], startsOn: '2026-11-27' }
    assert.equal(await code([TERMS[0], crossing]), 'E_TERMS_OVERLAP')
    assert.equal(await code([{ ...TERMS[2], endsOn: '2027-09-01' }]), 'E_OUT_OF_YEAR')
    assert.equal(await code([{ ...TERMS[0], startsOn: '2026-08-31' }]), 'E_OUT_OF_YEAR')
    assert.equal(await code([{ ...TERMS[0], endsOn: '2026-08-01' }]), 'E_INVALID_PERIOD')
    assert.equal(await code([TERMS[0], { ...TERMS[1], name: 'trimestre 1' }]), 'E_NAME_TAKEN')
    assert.equal(await code([]), 'VALIDATION_ERROR')
    const { termPlans: none } = await show()
    assert.isEmpty(none)

    const ids: string[] = []
    for (const name of ['A', 'B']) {
      const { data } = await send(browser, 'POST', plans, { name, levelIds: [], terms: TERMS })
      ids.push(data.id)
    }
    const { termPlans } = await show()
    const [a, b] = termPlans
    const stolen = { version: 1, name: 'A', levelIds: [], terms: [b.terms[0]] }
    const refused = await send(browser, 'PUT', `term-plans/${ids[0]}`, stolen)
    assert.equal(refused.error.code, 'E_REFERENCE_NOT_FOUND')
    const twice = { ...stolen, terms: [a.terms[0], { ...a.terms[1], id: a.terms[0].id }] }
    assert.equal(await statusOf(browser, 'PUT', `term-plans/${ids[0]}`, twice), 422)
    const lost = { ...stolen, levelIds: [randomUUID()], terms: a.terms }
    const unknown = await send(browser, 'PUT', `term-plans/${ids[0]}`, lost)
    assert.equal(unknown.error.code, 'E_REFERENCE_NOT_FOUND')
  })

  test('and closures keep the year from shrinking', async ({ client, assert }) => {
    const { browser, yearId, show } = await startYear(client)
    const content = { name: 'Trimestres', levelIds: [], terms: TERMS }
    const { data } = await send(browser, 'POST', `years/${yearId}/term-plans`, content)
    const shrink = () => codeOf(browser, 'PATCH', `years/${yearId}`, { endsOn: '2027-06-30' })
    assert.equal(await shrink(), 'E_OUT_OF_YEAR')
    assert.equal(await statusOf(browser, 'DELETE', `term-plans/${data.id}`), 200)

    const summer = { startsOn: '2027-07-03', endsOn: '2027-08-31' }
    const closure = { name: 'Été', kind: 'holidays', ...summer }
    const added = await send(browser, 'POST', `years/${yearId}/closures`, closure)
    assert.equal(await shrink(), 'E_OUT_OF_YEAR')
    assert.equal(await statusOf(browser, 'DELETE', `closures/${added.data.id}`), 200)
    assert.isNull(await shrink())
    const { endsOn } = await show()
    assert.equal(endsOn, '2027-06-30')
  })
})

test.group('Closures', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('can cross, and stay in the year', async ({ client, assert }) => {
    const { browser, yearId, show } = await startYear(client)
    const url = `years/${yearId}/closures`
    const holidays = {
      name: 'Toussaint',
      kind: 'holidays',
      startsOn: '2026-10-17',
      endsOn: '2026-11-01',
    }
    const only = { startsOn: '2026-11-01', endsOn: '2026-11-01' }
    const day = { name: 'Jour férié', kind: 'public_holiday', ...only }
    const { data } = await send(browser, 'POST', url, holidays)
    assert.equal(await statusOf(browser, 'POST', url, day), 200)
    const { closures } = await show()
    assert.deepEqual(
      closures.map(({ name }: any) => name),
      ['Toussaint', 'Jour férié']
    )

    assert.equal(await statusOf(browser, 'POST', url, { ...day, kind: 'party' }), 422)
    assert.equal(await statusOf(browser, 'POST', url, { ...day, kind: undefined }), 422)
    const outside = { ...day, startsOn: '2027-09-01', endsOn: '2027-09-01' }
    assert.equal(await codeOf(browser, 'POST', url, outside), 'E_OUT_OF_YEAR')
    const backwards = await send(browser, 'PATCH', `closures/${data.id}`, { endsOn: '2026-10-01' })
    assert.equal(backwards.error.code, 'E_INVALID_PERIOD')
    const moved = await send(browser, 'PATCH', `closures/${data.id}`, {
      startsOn: '2026-10-16',
      kind: 'bridge',
    })
    assert.equal(moved.status, 200)
    const { closures: after } = await show()
    assert.deepEqual(after[0], {
      id: data.id,
      ...holidays,
      kind: 'bridge',
      startsOn: '2026-10-16',
    })
    const unknown = await send(browser, 'POST', `years/${randomUUID()}/closures`, day)
    assert.equal(unknown.status, 404)
  })
})
