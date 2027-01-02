import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import router from '@adonisjs/core/services/router'
import testUtils from '@adonisjs/core/services/test_utils'
import { GRAVE_ROUTES } from '#contracts/mfa'
import { assertGraveRoutesExist, assertRoutesHaveRules } from '#services/route_rules'
import { PASSWORD, createActive } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { createReferenceSchool } from '#tests/helpers/school'
import { onSchoolDay } from '#tests/helpers/school_day'

const PUBLIC = [
  'GET /api',
  'GET /api/calendars/:token',
  'GET /api/display-images/:id',
  'POST /api/display/code',
  'GET /api/health/live',
  'GET /api/health/ready',
  'GET /api/school',
  'GET /api/auth/methods',
  'GET /api/auth/link',
  'POST /api/auth/link',
  'DELETE /api/auth/link',
  'GET /api/auth/providers/:id/start',
  'GET /api/auth/providers/:id/return',
  'POST /api/auth/providers/:id/logout',
  'GET /api/school/logo/:id',
  'POST /api/auth/activation',
  'POST /api/auth/activation/check',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  'POST /api/auth/password/check',
  'POST /api/auth/password/forgotten',
  'POST /api/auth/password/reset',
]

/**
 * Changes that only need an open session. A new route goes here or among the
 * grave ones.
 */
const WITHOUT_PROOF = [
  'DELETE /api/account/links/:id',
  'DELETE /api/people/:id/account/links/:linkId',
  'POST /api/auth/device',
  'POST /api/settings/sign-in/preview',
  'POST /api/timetables/:id/solver-check',
  'POST /api/timetables/:id/calculations',
  'POST /api/calculations/:id/stop',
  'POST /api/timetables/:id/repairs',
  'POST /api/days/:day/repairs',
  'POST /api/occurrences/moves',
  'POST /api/calculations/:id/accept',
  'DELETE /api/calculations/:id',
  'POST /api/account/calendars',
  'DELETE /api/account/calendars/:id',
  'POST /api/displays',
  'POST /api/displays/power',
  'PUT /api/displays/:id',
  'DELETE /api/displays/:id',
  'POST /api/displays/:id/preview',
  'POST /api/display-images',
  'POST /api/display-messages',
  'POST /api/display-messages/:id/stop',
  'POST /api/alerts',
  'POST /api/alerts/:id/end',
  'POST /api/alert-models',
  'PUT /api/alert-models/:id',
  'DELETE /api/alert-models/:id',
  'PUT /api/occurrences/:id/roll-call',
  'PUT /api/occurrences/:id/roll-call/pupils/:pupilId',
  'POST /api/absences/decisions',
  'POST /api/pupils/:id/statements',
  'DELETE /api/absence-statements/:id',
  'POST /api/absences/notices/preview',
  'POST /api/absences/notices',
  'POST /api/family/pupils/:id/statements',
  'DELETE /api/family/statements/:id',
  'PUT /api/family/statements/:id/file',
  'PUT /api/attendance/settings',
  'POST /api/incident-kinds',
  'PATCH /api/incident-kinds/:id',
  'PUT /api/record-settings',
  'POST /api/incidents',
  'PUT /api/incidents/:id',
  'POST /api/punishments',
  'POST /api/sanctions',
  'PUT /api/measures/:id',
  'POST /api/measures/:id/cancellation',
  'PUT /api/measures/:id/publication',
  'PUT /api/measures/:id/outcome',
  'POST /api/measures/:id/pronouncement',
  'POST /api/measures/:id/lifting',
  'POST /api/notebook-entries',
  'PUT /api/notebook-entries/:id',
  'POST /api/notebook-entries/:id/remove',
  'PUT /api/notebook-entries/:id/publication',
  'POST /api/family/record/signatures',
  'POST /api/support-plans',
  'PUT /api/support-plans/:id',
  'POST /api/support-plans/:id/remove',
  'PUT /api/attendance/thresholds/:month',
  'POST /api/letters/preview',
  'POST /api/letters',
  'POST /api/letter-templates',
  'PUT /api/letter-templates/:id',
  'DELETE /api/letter-templates/:id',
  'PUT /api/letterhead',
  'PUT /api/study/:day/:startMinute/:endMinute/:place',
  'PUT /api/leave-rules',
  'POST /api/exemptions',
  'PUT /api/exemptions/:id',
  'DELETE /api/exemptions/:id',
  'POST /api/absence-reasons',
  'PATCH /api/absence-reasons/:id',
  'DELETE /api/absence-reasons/:id',
  'PUT /api/occurrences/:id/substitute',
  'PUT /api/occurrences/:id/teachers',
  'PUT /api/occurrences/:id/hours',
  'PUT /api/occurrences/:id/note',
  'PUT /api/occurrences/:id/room-choice',
  'PUT /api/settings/substitution-offers',
  'PUT /api/settings/weather',
  'POST /api/settings/transit/networks',
  'DELETE /api/settings/transit/networks/:id',
  'PUT /api/settings/transit/networks/:id/stations',
  'PUT /api/occurrences/:id/offer',
  'DELETE /api/occurrences/:id/offer',
  'POST /api/substitution-offers/:id/take',
  'POST /api/substitution-offers/:id/decline',
  'POST /api/occurrences',
  'POST /api/occurrences/check',
  'POST /api/occurrences/cancellations',
  'POST /api/occurrences/restorations',
  'POST /api/occurrences/:id/join',
  'POST /api/occurrences/:id/remove',
  'POST /api/bookings',
  'PUT /api/bookings/:id/decision',
  'DELETE /api/bookings/:id',
  'POST /api/equipment',
  'PATCH /api/equipment/:id',
  'DELETE /api/equipment/:id',
  'PUT /api/occurrences/:id/cancellation',
  'PUT /api/occurrences/:id/place',
  'PUT /api/occurrences/:id/rooms',
  'POST /api/occurrences/:id/exchange',
  'POST /api/occurrences/:id/restore',
  'POST /api/teacher-absences',
  'PATCH /api/teacher-absences/:id',
  'DELETE /api/teacher-absences/:id',
  'POST /api/group-absences',
  'POST /api/group-absences/preview',
  'POST /api/group-absences/:id/remove',
  'POST /api/years/:id/groups',
  'PATCH /api/groups/:id',
  'DELETE /api/groups/:id',
  'PUT /api/groups/:id/head-teachers',
  'POST /api/years/:id/courses',
  'PUT /api/years/:id/course-hours',
  'PUT /api/courses/:id',
  'DELETE /api/courses/:id',
  'POST /api/groups/:id/pupils',
  'POST /api/departures',
  'POST /api/departures/cancel',
  'POST /api/years/:id/copy',
  'PUT /api/years/:id/choices',
  'PUT /api/years/:id/levels/:levelId/electives',
  'POST /api/years/:id/levels/:levelId/elective-plan',
  'POST /api/elective-plans/:id/groups',
  'POST /api/elective-plans/:id/groups/remove',
  'PUT /api/elective-plans/:id/pupils',
  'POST /api/elective-plans/:id/apply',
  'DELETE /api/elective-plans/:id',
  'POST /api/groups/:id/new-pupils',
  'POST /api/groups/:id/pupils/remove',
  'POST /api/class-changes',
  'PUT /api/levels/order',
  'POST /api/levels',
  'PATCH /api/levels/:id',
  'DELETE /api/levels/:id',
  'POST /api/levels/:id/trainings',
  'PATCH /api/trainings/:id',
  'DELETE /api/trainings/:id',
  'PUT /api/groups/:id/trainings',
  'PUT /api/years/:id/pupil-trainings',
  'PUT /api/trainings/:id/offers',
  'PUT /api/years/:id/orientations',
  'POST /api/years/:id/orientations/confirm',
  'PUT /api/years/:id/orientation-decisions',
  'POST /api/subjects',
  'PATCH /api/subjects/:id',
  'DELETE /api/subjects/:id',
  'PUT /api/subjects/:id/teachers',
  'POST /api/sites',
  'PATCH /api/sites/:id',
  'DELETE /api/sites/:id',
  'POST /api/room-types',
  'PATCH /api/room-types/:id',
  'DELETE /api/room-types/:id',
  'POST /api/rooms',
  'PATCH /api/rooms/:id',
  'DELETE /api/rooms/:id',
  'POST /api/years',
  'PATCH /api/years/:id',
  'DELETE /api/years/:id',
  'POST /api/years/:id/term-plans',
  'PUT /api/term-plans/:id',
  'DELETE /api/term-plans/:id',
  'POST /api/years/:id/closures',
  'POST /api/years/:id/closures/batch',
  'PATCH /api/closures/:id',
  'DELETE /api/closures/:id',
  'PUT /api/years/:id/slots',
  'PUT /api/years/:id/weeks',
  'POST /api/years/:id/timetables',
  'PATCH /api/timetables/:id',
  'DELETE /api/timetables/:id',
  'POST /api/timetables/:id/lessons',
  'POST /api/timetables/:id/lessons/remove',
  'PATCH /api/lessons/:id',
  'POST /api/timetables/:id/moves',
  'POST /api/timetables/:id/publication',
  'POST /api/timetables/:id/agreements',
  'DELETE /api/conflict-agreements/:id',
  'POST /api/timetables/:id/links',
  'DELETE /api/lesson-links/:id',
  'POST /api/years/:id/rules/copy',
  'PUT /api/years/:id/rules/hours',
  'PUT /api/years/:id/rules/limits',
  'PUT /api/years/:id/rules/recess',
  'PUT /api/years/:id/rules/subjects',
  'PUT /api/years/:id/rules/places',
  'DELETE /api/imports/:id',
  'POST /api/imports/:id/check',
  'PUT /api/imports/:id/decisions',
  'POST /api/imports/:id/files',
  'POST /api/imports/:id/official-files',
  'DELETE /api/imports/:id/files/:fileId',
  'PUT /api/imports/:id/files/:fileId/columns',
  'POST /api/auth/mfa/code',
  'POST /api/auth/proof',
  'POST /api/account/password',
  'POST /api/account/recovery-email/confirm',
  'DELETE /api/account/sessions',
  'DELETE /api/account/sessions/:id',
  'DELETE /api/delegations/:id',
  'PATCH /api/people/:id',
  'PATCH /api/staff/people/:id',
  'POST /api/people/:id/account/disable',
  'PUT /api/years/:id/options',
  'POST /api/years/:id/forms',
  'POST /api/years/:id/forms/preview',
  'PUT /api/forms/:id',
  'DELETE /api/forms/:id',
  'POST /api/forms/:id/sheets',
  'POST /api/forms/:id/scans',
  'POST /api/form-scans/:id/retry',
  'POST /api/form-pages/:id/sheet',
  'DELETE /api/form-pages/:id/sheet',
  'PUT /api/form-sheets/:id/answer',
  'POST /api/forms/:id/choices',
  'POST /api/forms/:id/close',
  'POST /api/years/:id/placement-wishes',
  'PUT /api/placement-wishes/:id',
  'DELETE /api/placement-wishes/:id',
  'PUT /api/years/:id/levels/:levelId/classes',
  'POST /api/years/:id/levels/:levelId/class-plan',
  'PUT /api/class-plans/:id/pupils',
  'POST /api/class-plans/:id/apply',
  'DELETE /api/class-plans/:id',
  'PUT /api/subjects/:id/parts',
  'PUT /api/people/:id/photo',
  'DELETE /api/people/:id/photo',
  'PUT /api/photos/permissions',
  'POST /api/photos/matches',
  'PUT /api/family/pupils/:id/photo',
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

  test('ask for a recent proof before the grave changes', ({ assert }) => {
    const changes = listRoutes()
      .flatMap(({ methods, pattern }) => methods.map((method) => `${method} ${pattern}`))
      .filter((route) => !/^(GET|HEAD) /.test(route) && !PUBLIC.includes(route))
    assert.sameMembers(changes, [...GRAVE_ROUTES, ...WITHOUT_PROOF])
    assert.throws(() => assertGraveRoutesExist([rule('access')]), /POST \/api\/staff/)
  })

  test('close every route that is not listed as public', async ({ client, assert }) => {
    const open: string[] = []
    for (const { methods, pattern } of listRoutes()) {
      const method = methods[0] as 'GET'
      const url = pattern.replace(':id', randomUUID())
      const response = await new TestBrowser(client).send(method, url)
      if (response.status() !== 401) open.push(`${method} ${pattern}`)
      else if (pattern === '/api/display')
        assert.equal(response.body().error.code, 'E_DISPLAY_UNLINKED')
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
