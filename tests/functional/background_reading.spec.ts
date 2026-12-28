import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import Session from '#models/session'
import { signInStaff } from '#tests/helpers/family'

test.group('Background reading', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('does not keep the session of an unattended computer', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'school_life')
    const before = DateTime.now().minus({ minutes: 30 })
    await Session.query().update({ lastSeenAt: before.toJSDate() })
    const readAge = async (headers?: Record<string, string>) => {
      const response = await browser.send('GET', '/api/auth/session', undefined, headers)
      response.assertStatus(200)
      const { lastSeenAt } = await Session.firstOrFail()
      return Math.round(DateTime.now().diff(lastSeenAt).as('minutes'))
    }
    assert.equal(await readAge({ 'x-gadia-background': '1' }), 30)
    assert.equal(await readAge(), 0)
  })
})
