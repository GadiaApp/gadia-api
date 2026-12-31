import { test } from '@japa/runner'
import ace from '@adonisjs/core/services/ace'
import testUtils from '@adonisjs/core/services/test_utils'
import IdentityProvider from '#models/identity_provider'
import SecurityEvent from '#models/security_event'
import { readChoices } from '#services/sign_in_methods/space_settings'
import { openJourney } from '#tests/helpers/provider_journey'
import { createReferenceSchool } from '#tests/helpers/school'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createProvider, openSpace } from '#tests/helpers/spaces'

test.group('Sign-in commands', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  group.each.setup(() => {
    ace.ui.switchMode('raw')
    return () => ace.ui.switchMode('normal')
  })
  onSchoolDay(group)

  const run = async (name: string, options: string[] = []) => {
    ace.ui.logger.flushLogs()
    const command = await ace.exec(name, options)
    const lines = command.logger.getLogs().map(({ message }) => message)
    return { lines, isRefused: command.exitCode === 1 }
  }
  const choiceOf = async (role: string) => {
    const choices = await readChoices()
    return choices.find((choice) => choice.role === role)!
  }

  test('tries the providers that are on, and never writes an address or a key', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { id, fake } = await openJourney(client, cleanup)
    await createProvider({ name: 'Ancien ENT', isActive: false })
    await openSpace('pupil', false, [id])
    const { lines } = await run('sign_in:show', ['--check'])
    assert.includeMembers(lines, [
      'provider on found Mon ENT',
      'provider off secret Ancien ENT',
      'space pupil - 1',
      'space guardian gadia 0',
    ])
    for (const value of [fake.keys.issuer, fake.keys.clientSecret]) {
      assert.notInclude(lines.join('\n'), value)
    }
    await IdentityProvider.query().where({ id }).update({ issuer: 'http://127.0.0.1:1' })
    const after = await run('sign_in:show', ['--check'])
    assert.equal(after.lines[0], 'provider on unreachable Mon ENT')
    const quiet = await run('sign_in:show')
    assert.include(quiet.lines, 'provider on unchecked Mon ENT')
  })

  test('opens a space again, and leaves its provider', async ({ assert }) => {
    const { id } = await createProvider()
    await createReferenceSchool()
    await openSpace('pupil', false, [id], 'Fermé')
    const { lines } = await run('sign_in:open', ['pupil'])
    assert.lengthOf(lines, 1)
    assert.match(lines[0], /^opened pupil \d+$/)
    assert.containsSubset(await choiceOf('pupil'), { isGadiaAllowed: true, providerIds: [id] })
    const [event, ...others] = await SecurityEvent.query().where('kind', 'sign_in_methods_changed')
    assert.deepEqual([event.actorId, others.length], [null, 0])
    await run('sign_in:open', ['pupil'])
    assert.lengthOf(await SecurityEvent.query().where('kind', 'sign_in_methods_changed'), 1)
  })

  test('refuses a space that does not exist, and opens none', async ({ assert }) => {
    const { id } = await createProvider()
    await openSpace('pupil', false, [id])
    const { isRefused } = await run('sign_in:open', ['pupil', 'parents'])
    assert.isTrue(isRefused)
    const { isGadiaAllowed } = await choiceOf('pupil')
    assert.isFalse(isGadiaAllowed)
  })
})
