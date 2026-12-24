import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import router from '@adonisjs/core/services/router'
import testUtils from '@adonisjs/core/services/test_utils'
import { assertRoutesHaveRules } from '#services/route_rules'
import { PASSWORD, createActive } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { createReferenceSchool } from '#tests/helpers/school'
import { onSchoolDay } from '#tests/helpers/school_day'

const PUBLIC = [
  'GET /api',
  'GET /api/health/live',
  'GET /api/health/ready',
  'POST /api/auth/activation',
  'POST /api/auth/activation/check',
  'POST /api/auth/login',
  'POST /api/auth/logout',
]

/**
 * Routes of the application, without those that the tests add
 */
function listRoutes() {
  return Object.values(router.toJSON())
    .flat()
    .filter(({ pattern }) => pattern.startsWith('/api') && !pattern.startsWith('/api/test/'))
}

const rule = (...names: string[]) => ({
  methods: ['GET'],
  pattern: '/api/example',
  middleware: { all: () => [() => {}, ...names.map((name) => ({ name }))] },
})

test.group('Rules of the routes', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are required, once', ({ assert }) => {
    assertRoutesHaveRules(listRoutes())
    assertRoutesHaveRules([rule('access'), { ...rule('access'), pattern: '/pupils' }])
    for (const wrong of [rule(), rule('other'), rule('access', 'access')]) {
      assert.throws(() => assertRoutesHaveRules([wrong]), /GET \/api\/example/)
    }
    for (const pattern of ['*', '/:area/pupils', '/pupils']) {
      assert.throws(() => assertRoutesHaveRules([{ ...rule(), pattern }]), /one access rule/)
    }
  })

  test('refuse to start before the routes are known', ({ assert }) => {
    assert.throws(() => assertRoutesHaveRules([]), 'The API has no route')
  })

  test('close every route that is not listed as public', async ({ client, assert }) => {
    const open: string[] = []
    for (const { methods, pattern } of listRoutes()) {
      const method = methods[0] as 'GET'
      const url = pattern.replace(':id', randomUUID())
      const response = await new TestBrowser(client).send(method, url)
      if (response.status() !== 401) open.push(`${method} ${pattern}`)
      else if (response.body().error.code !== 'E_SIGNED_OUT') open.push(`${method} ${pattern}`)
    }
    assert.sameMembers(open, PUBLIC)
  })

  test('give nothing to a person without any link', async ({ client, assert }) => {
    const { paul, classB } = await createReferenceSchool()
    await createActive('Anne')
    const browser = new TestBrowser(client)
    await browser.send('POST', '/api/auth/login', { login: 'anne.martin', password: PASSWORD })
    for (const url of [
      '/api/groups',
      `/api/groups/${classB.id}/pupils`,
      `/api/pupils/${paul.id}`,
    ]) {
      const response = await browser.send('GET', url)
      response.assertStatus(403)
      assert.equal(response.body().error.code, 'E_RIGHT_MISSING')
    }
  })
})
