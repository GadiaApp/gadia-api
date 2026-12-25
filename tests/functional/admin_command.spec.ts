import { test } from '@japa/runner'
import ace from '@adonisjs/core/services/ace'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import Person from '#models/person'
import StaffRole from '#models/staff_role'
import { listAlerts } from '#services/staff_directory'
import { TestBrowser } from '#tests/helpers/browser'
import { signInStaff } from '#tests/helpers/family'
import { breakLog, listEvents } from '#tests/helpers/logs'
import { onSchoolDay } from '#tests/helpers/school_day'

const PASSWORD = 'une phrase assez longue'

/**
 * Runs a command and returns what it shows, one line per item
 */
async function run(name: string, args: string[] = []) {
  ace.ui.switchMode('raw')
  const command = await ace.exec(name, args)
  const lines = command.logger.getLogs().map(({ message }) => message)
  return { command, lines, text: lines.join('\n') }
}

const create = (firstName = 'Hélène', lastName = 'Dupont', ...others: string[]) =>
  run('admin:create', [`--first-name=${firstName}`, `--last-name=${lastName}`, ...others])

test.group('Command | admin:create', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('gives a school its first administrator', async ({ client, assert }) => {
    const { command, text } = await create()
    command.assertSucceeded()
    assert.match(text, /^Login: helene\.dupont$/m)
    const code = text.match(/^Code: (\S+)$/m)![1]

    const browser = new TestBrowser(client)
    const response = await browser.send('POST', '/api/auth/activation', {
      login: 'helene.dupont',
      code,
      password: PASSWORD,
    })
    response.assertStatus(200)
    assert.equal(response.body().data.step, 'setup')

    const { id } = await Person.firstOrFail()
    const { role, startsOn, endsOn } = await StaffRole.firstOrFail()
    assert.deepEqual(
      { role, startsOn, endsOn },
      {
        role: 'admin',
        startsOn: '2026-10-01',
        endsOn: null,
      }
    )
    assert.deepInclude(await listEvents(), { kind: 'role_given', personId: id, actorId: null })
    assert.deepInclude(await listEvents(), { kind: 'code_issued', personId: id, actorId: null })
  })

  test('is refused when there is one, unless it is said', async ({ assert }) => {
    await create()
    const again = await create('Karim', 'Picard')
    again.command.assertFailed()
    assert.match(again.command.error.message, /already has an administrator/)
    assert.lengthOf(await Person.all(), 1)

    const forced = await create('Karim', 'Picard', '--even-if-one')
    forced.command.assertSucceeded()
    assert.lengthOf(await StaffRole.all(), 2)
  })

  test('is possible again when no administrator is left', async () => {
    await create()
    await Account.query().update({ status: 'disabled' })
    const { command } = await create('Karim', 'Picard')
    command.assertSucceeded()
  })

  test('creates one administrator when it runs twice at once', async ({ assert }) => {
    await Promise.all([create(), create('Karim', 'Picard')])
    assert.lengthOf(await StaffRole.all(), 1)
    assert.lengthOf(await Person.all(), 1)
  })

  test('refuses a name that no screen would accept', async ({ assert }) => {
    for (const name of ['   ', 'a'.repeat(101), 'Hé\u0007lène']) {
      const { command } = await create(name)
      command.assertFailed()
    }
    assert.lengthOf(await Person.all(), 0)
  })

  test('creates nothing when the log cannot be written', async ({ assert, cleanup }) => {
    await breakLog('security_events', cleanup)
    const { command, text } = await create()
    command.assertFailed()
    assert.notMatch(text, /Code:/)
    assert.lengthOf(await Person.all(), 0)
    assert.lengthOf(await StaffRole.all(), 0)
  })

  test('is told to the management', async ({ client, assert }) => {
    const manager = await signInStaff(client, 'management')
    await create()
    const response = await manager.browser.send('GET', '/api/staff/alerts')
    const [alert] = response.body().data
    assert.containsSubset(alert, {
      role: 'admin',
      byServer: true,
      actor: null,
      person: { lastName: 'Dupont' },
    })
    assert.lengthOf(await listAlerts(), 1)
  })
})

test.group('Command | admin:list', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('shows the login and the state of each administrator', async ({ client, assert }) => {
    const { lines } = await run('admin:list')
    assert.deepEqual(lines, [])

    await signInStaff(client, 'management')
    await create()
    await create('Karim', 'Picard', '--even-if-one')
    await Account.query()
      .where('login', 'karim.picard')
      .update({ status: 'active', passwordHash: 'unused' })
    const listed = await run('admin:list')
    assert.deepEqual(listed.lines, ['helene.dupont pending', 'karim.picard active'])
  })

  const listed = async () => {
    const { lines } = await run('admin:list')
    return lines
  }

  test('leaves out a role that is over or has not started', async ({ assert }) => {
    await create()
    await StaffRole.query().update({ startsOn: '2026-09-01', endsOn: '2026-09-30' })
    assert.deepEqual(await listed(), [])
    await StaffRole.query().update({ startsOn: '2026-10-02', endsOn: null })
    assert.deepEqual(await listed(), [])
  })
})
