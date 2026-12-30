import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import { SERVER } from '#contracts/logs'
import Account from '#models/account'
import IdentityProvider from '#models/identity_provider'
import SecurityEvent from '#models/security_event'
import Session from '#models/session'
import IdentityProviders, {
  checkProvider,
  openProvider,
} from '#services/sign_in_methods/identity_providers'
import { readSpaces } from '#services/sign_in_methods/space_methods'
import { createActive, outcome } from '#tests/helpers/accounts'
import type { TestBrowser } from '#tests/helpers/browser'
import { signInStaff } from '#tests/helpers/family'
import { startFakeProvider } from '#tests/helpers/fake_provider'
import { runJobs } from '#tests/helpers/jobs'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { signInAs } from '#tests/helpers/signed_in'
import { useMail } from '#tests/helpers/smtp_server'
import { linkAccount, openSpace, signInFrom } from '#tests/helpers/spaces'

const PATH = '/api/settings/identity-providers'
const SECRET = 'very-secret-value'
const KEYS = { issuer: 'https://ent.example.org/auth/openid', clientId: 'gadia' }
const NEW = { name: 'Mon ENT', ...KEYS, clientSecret: SECRET }

async function add(client: ApiClient) {
  const { browser, person } = await signInStaff(client, 'admin')
  const { id } = await dataOf(browser, 'POST', PATH, NEW)
  const change = (values: object) =>
    codeOf(browser, 'PUT', `${PATH}/${id}`, { name: NEW.name, ...KEYS, isActive: true, ...values })
  return { browser, person, id: id as string, change }
}

const readSpace = async (role: string) => {
  const spaces = await readSpaces()
  return spaces.find((space) => space.role === role)!
}

async function giveAddress(personId: string, recoveryEmail: string) {
  const recoveryEmailVerifiedAt = DateTime.now().minus({ days: 8 }).toJSDate()
  await Account.query().where({ personId }).update({ recoveryEmail, recoveryEmailVerifiedAt })
}

test.group('Settings of an identity provider', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('never give the secret back', async ({ client, assert }) => {
    const { browser, id, change } = await add(client)
    assert.isNull(await change({ clientSecret: `${SECRET}-2` }))
    const { providers } = await dataOf(browser, 'GET', '/api/settings/sign-in')
    assert.containsSubset(providers, [
      {
        ...{ id, name: 'Mon ENT', ...KEYS, isActive: true, isReadable: true, linkCount: 0 },
        returnUrl: `http://localhost:3333/api/auth/providers/${id}/return`,
        lastCheck: null,
      },
    ])
    const { rows } = await db.rawQuery(
      'select to_jsonb(p)::text as text from identity_providers p union all select to_jsonb(e)::text from security_events e'
    )
    assert.notInclude(JSON.stringify([providers, rows]), SECRET)
    const access = await openProvider(id)
    assert.equal(access?.clientSecret, `${SECRET}-2`)
  })

  test('are only for an administrator with a recent proof', async ({ client, assert }) => {
    const { browser: manager } = await signInStaff(client, 'management')
    for (const [method, url] of [
      ['GET', '/api/settings/sign-in'],
      ['PUT', '/api/settings/sign-in'],
      ['POST', PATH],
      ['POST', `${PATH}/check`],
    ] as const) {
      assert.equal(await codeOf(manager, method, url), 'E_RIGHT_MISSING')
    }
    const { browser } = await signInStaff(client, 'admin')
    await Session.query().update({ provedAt: DateTime.now().minus({ hours: 1 }).toJSDate() })
    assert.equal(await codeOf(browser, 'POST', PATH, NEW), 'E_PROOF_REQUIRED')
    assert.equal(await codeOf(browser, 'POST', `${PATH}/check`, NEW), 'E_PROOF_REQUIRED')
  })

  test('refuse {$self}')
    .with([
      'http://ent.example.org',
      'https://user:pass@ent.example.org',
      'https://ent.example.org?x=1',
      'https://ent.example.org#x',
      'ent.example.org',
      'https://ent.example.org/.well-known/openid-configuration',
    ])
    .run(async ({ client, assert }, issuer) => {
      const { browser } = await signInStaff(client, 'admin')
      assert.equal(await codeOf(browser, 'POST', PATH, { ...NEW, issuer }), 'VALIDATION_ERROR')
    })

  test('keep the secret and the links for their address', async ({ client, assert }) => {
    const { browser, id, change } = await add(client)
    const issuer = 'https://other.example.org'
    for (const same of [KEYS.issuer, `${KEYS.issuer}/`, KEYS.issuer.replace('ent', 'ENT')]) {
      const again = { ...NEW, issuer: same }
      assert.equal(await codeOf(browser, 'POST', PATH, again), 'E_PROVIDER_EXISTS')
    }
    assert.equal(await change({ issuer }), 'E_SECRET_NEEDED')
    const check = { id, clientId: 'gadia', issuer }
    assert.equal(await codeOf(browser, 'POST', `${PATH}/check`, check), 'E_SECRET_NEEDED')

    const { id: accountId } = await createActive()
    await linkAccount(accountId, id)
    assert.equal(await change({ issuer, clientSecret: 'other' }), 'E_PROVIDER_LINKED')
    await db.from('external_identities').delete()
    assert.isNull(await change({ issuer, clientSecret: 'other' }))
  })

  test('close the sessions of a provider that is off, not its links', async ({
    client,
    assert,
  }) => {
    const { id, change } = await add(client)
    await change({})
    const { id: personId } = await createPerson()
    const outside = await signInFrom(client, personId, id)
    const direct = await signInAs(client, personId)
    assert.isNull(await codeOf(outside, 'GET', '/api/auth/session'))
    assert.isNull(await change({ isActive: false }))
    assert.equal(await codeOf(outside, 'GET', '/api/auth/session'), 'E_SIGNED_OUT')
    assert.isNull(await codeOf(direct, 'GET', '/api/auth/session'))
    assert.isNull(await openProvider(id))
    const links = await db.from('external_identities')
    assert.lengthOf(links, 1)
  })

  test('ask what to do with a space that only this provider opens', async ({ client, assert }) => {
    const { browser, id, change } = await add(client)
    await change({})
    await openSpace('guardian', false, [id])
    await openSpace('pupil', false, [id])
    await openSpace('teacher', true, [id])
    const off = { name: NEW.name, ...KEYS, isActive: false }
    const refused = await browser.send('PUT', `${PATH}/${id}`, {
      ...off,
      instead: [{ role: 'pupil', isGadiaAllowed: false }],
    })
    assert.containsSubset(refused.body().error, { code: 'E_ONLY_WAY_IN', count: 1 })
    assert.containsSubset(await readSpace('pupil'), {
      isGadiaAllowed: false,
      providers: [{ id }],
    })

    const instead = [
      { role: 'pupil', isGadiaAllowed: false },
      { role: 'guardian', isGadiaAllowed: true },
      { role: 'teacher', isGadiaAllowed: false },
    ]
    assert.isNull(await change({ isActive: false, instead }))
    assert.containsSubset(await readSpace('pupil'), { isGadiaAllowed: false, providers: [] })
    assert.containsSubset(await readSpace('guardian'), { isGadiaAllowed: true, providers: [] })
    assert.containsSubset(await readSpace('teacher'), { isGadiaAllowed: true, providers: [] })

    assert.isNull(await change({}))
    const { providers } = await readSpace('teacher')
    assert.isEmpty(providers)
  })

  test('warn the other administrators and the management', async ({ client, assert, cleanup }) => {
    const mail = await useMail(cleanup)
    const { browser, person } = await signInStaff(client, 'admin')
    const people = [person]
    for (const role of ['admin', 'management', 'school_life'] as const) {
      const { person: other } = await signInStaff(client, role)
      people.push(other)
    }
    for (const [index, { id }] of people.entries()) await giveAddress(id, `p${index}@ecole.example`)
    await dataOf(browser, 'POST', PATH, NEW)
    await browser.send('POST', '/api/auth/logout')
    await runJobs()
    assert.sameMembers(
      mail.messages.flatMap(({ to }) => to),
      ['p1@ecole.example', 'p2@ecole.example']
    )
    const [{ subject, text }] = mail.messages
    assert.equal(subject, 'La connexion à Gadia a été modifiée')
    assert.notInclude(text, 'Mon ENT')
  })

  test('are told on the home page of the management', async ({ client, assert }) => {
    const { browser, id, change } = await add(client)
    await change({})
    await openSpace('guardian', true, [id])
    await change({ isActive: false })
    const { browser: manager } = await signInStaff(client, 'management')
    const changes = await dataOf(manager, 'GET', '/api/sign-in-changes')
    assert.lengthOf(changes, 4)
    const spaces = changes.flatMap(({ space }: { space: object | null }) => space ?? [])
    assert.deepEqual(spaces, [{ role: 'guardian', isGadiaAllowed: true, providers: [] }])
    assert.equal(changes.filter((one: any) => one.provider === 'Mon ENT').length, 3)
    assert.isTrue(changes.every((one: any) => one.actor.lastName === 'admin'))
    const { browser: other } = await signInStaff(client, 'school_life')
    assert.equal(
      await codeOf(other as TestBrowser, 'GET', '/api/sign-in-changes'),
      'E_RIGHT_MISSING'
    )
    assert.isNull(await codeOf(browser, 'GET', '/api/sign-in-changes'))
  })

  test('stay readable when the key of the instance has changed', async ({ client, assert }) => {
    const { browser, id, change } = await add(client)
    await change({})
    await IdentityProvider.query().update({ clientSecret: 'sealed by another key' })
    assert.isNull(await openProvider(id))
    const { providers } = await dataOf(browser, 'GET', '/api/settings/sign-in')
    assert.isFalse(providers[0].isReadable)
    assert.isNull(await change({ clientSecret: SECRET }))
    assert.isNotNull(await openProvider(id))
  })

  test('remember the last try', async ({ client, assert, cleanup }) => {
    const fake = await startFakeProvider()
    cleanup(() => fake.stop())
    const { issuer, clientId } = fake.keys
    const keys = { issuer, clientId }
    const id = await db.transaction((trx) =>
      new IdentityProviders(SERVER, '2026-10-01', trx).create({ name: 'ENT', ...fake.keys })
    )
    const { browser } = await signInStaff(client, 'admin')
    const readLast = async () => {
      const { providers } = await dataOf(browser, 'GET', '/api/settings/sign-in')
      return providers[0].lastCheck && providers[0].lastCheck.worked
    }
    assert.isNull(await readLast())
    assert.equal(await checkProvider({ id, ...keys }), 'found')
    assert.isTrue(await readLast())
    assert.equal(await checkProvider({ id, ...keys, clientSecret: 'typed' }), 'wrong_answer')
    assert.isTrue(await readLast())
    fake.spoil({ answer: 'refused' })
    assert.equal(await checkProvider({ id, ...keys }), 'wrong_answer')
    assert.isFalse(await readLast())
    assert.equal(await outcome(checkProvider(keys)), 'E_SECRET_NEEDED')
    const events = await SecurityEvent.query().where('kind', 'identity_provider_changed')
    assert.lengthOf(events, 1)
  })
})
