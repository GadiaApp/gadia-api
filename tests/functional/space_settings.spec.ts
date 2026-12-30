import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { SPACES } from '#contracts/sign_in'
import type { Role } from '#contracts/session'
import Account, { type AccountStatus } from '#models/account'
import type Person from '#models/person'
import SecurityEvent from '#models/security_event'
import AccountService from '#services/account_service'
import type { SpaceChoice, SpaceEffect } from '#services/sign_in_methods/space_settings'
import { TestBrowser } from '#tests/helpers/browser'
import { addGuardian, signInStaff } from '#tests/helpers/family'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { createReferenceSchool } from '#tests/helpers/school'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'
import { createProvider, linkAccount } from '#tests/helpers/spaces'

const PATH = '/api/settings/sign-in'

/**
 * The seven spaces, opened by Gadia accounts except these
 */
const choose = (changes: Partial<Record<Role, Partial<SpaceChoice>>> = {}) => ({
  spaces: SPACES.map((role) => ({
    ...{ role, isGadiaAllowed: true, providerIds: [], message: null },
    ...changes[role],
  })),
})

async function setup(client: ApiClient) {
  const { browser } = await signInStaff(client, 'admin')
  return { browser, provider: await createProvider() }
}

/**
 * A guardian of this pupil. An account needs a password to be active.
 */
async function createGuardian(
  pupil: Person,
  ways: { passwordHash?: string; status?: AccountStatus } = {}
) {
  const person = await createPerson('Marc', 'Petit')
  await addGuardian(person, pupil)
  const [account] = await new AccountService().create([person.id])
  await Account.query()
    .where('id', account.id)
    .update({ status: ways.passwordHash ? 'active' : 'pending', ...ways })
  return account
}

test.group('Settings of the spaces', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('say how each space is opened, and how many people are linked', async ({
    client,
    assert,
  }) => {
    const { browser, provider } = await setup(client)
    const { paul } = await createReferenceSchool()
    const linked = await createGuardian(paul)
    await createGuardian(paul, { passwordHash: 'unused' })
    await linkAccount(linked.id, provider.id)
    const choice = choose({
      guardian: { isGadiaAllowed: false, providerIds: [provider.id] },
      pupil: { isGadiaAllowed: false, message: 'Ouverture lundi 15 mars' },
    })
    assert.isNull(await codeOf(browser, 'PUT', PATH, choice))
    const { spaces } = await dataOf(browser, 'GET', PATH)
    assert.deepEqual(
      spaces.map(({ people: _, linked: __, ...space }: Record<string, unknown>) => space),
      choice.spaces
    )
    const guardians = spaces.find(({ role }: { role: Role }) => role === 'guardian')
    assert.containsSubset(guardians, { people: 2, linked: 1 })
  })

  test('tell before who loses their way in, and change nothing', async ({ client, assert }) => {
    const { browser, provider } = await setup(client)
    const { paul } = await createReferenceSchool()
    await createGuardian(paul, { passwordHash: 'unused' })
    const link = await createGuardian(paul)
    const both = await createGuardian(paul, { passwordHash: 'unused' })
    await createGuardian(paul)
    await createGuardian(paul, { status: 'disabled', passwordHash: 'unused' })
    for (const { id } of [link, both]) await linkAccount(id, provider.id)
    const effectOf = async (guardian: Partial<SpaceChoice>) => {
      const effects: SpaceEffect[] = await dataOf(
        browser,
        'POST',
        `${PATH}/preview`,
        choose({ guardian })
      )
      return effects.find(({ role }) => role === 'guardian')!
    }
    const before = await dataOf(browser, 'GET', PATH)
    const { id } = provider
    assert.deepEqual(await effectOf({ isGadiaAllowed: false, providerIds: [id] }), {
      ...{ role: 'guardian', losing: 1, unlinked: 2 },
    })
    assert.deepEqual(await effectOf({ isGadiaAllowed: true, providerIds: [id] }), {
      ...{ role: 'guardian', losing: 0, unlinked: 0 },
    })
    assert.deepEqual(await effectOf({ isGadiaAllowed: false }), {
      ...{ role: 'guardian', losing: 2, unlinked: 0 },
    })
    assert.deepEqual(await dataOf(browser, 'GET', PATH), before)
  })

  test('refuse {what}')
    .with([
      { what: 'an administrator without Gadia', code: 'E_ADMIN_NEEDS_GADIA' },
      { what: 'an unknown provider', code: 'E_PROVIDER_UNKNOWN' },
      { what: 'a provider that is off', code: 'E_PROVIDER_UNKNOWN' },
      { what: 'a missing space', code: 'VALIDATION_ERROR' },
      { what: 'a space given twice', code: 'VALIDATION_ERROR' },
    ])
    .run(async ({ client, assert }, { what, code }) => {
      const { browser } = await setup(client)
      const off = await createProvider({ name: 'Off', isActive: false })
      const all = choose().spaces
      const bodies: Record<string, object> = {
        'an administrator without Gadia': choose({ admin: { isGadiaAllowed: false } }),
        'an unknown provider': choose({ pupil: { providerIds: [crypto.randomUUID()] } }),
        'a provider that is off': choose({ pupil: { providerIds: [off.id] } }),
        'a missing space': { spaces: all.slice(1) },
        'a space given twice': { spaces: [...all.slice(1), all[1]] },
      }
      assert.equal(await codeOf(browser, 'PUT', PATH, bodies[what]), code)
      assert.equal(await codeOf(browser, 'POST', `${PATH}/preview`, bodies[what]), code)
    })

  test('apply at once to an open session, and give it back', async ({ client, assert }) => {
    const { browser } = await setup(client)
    const { paul } = await createReferenceSchool()
    const pupil = await signInAs(client, paul.id)
    const stepOf = async () => {
      const { step } = await dataOf(pupil, 'GET', '/api/auth/session')
      return step
    }
    await codeOf(browser, 'PUT', PATH, choose({ pupil: { isGadiaAllowed: false } }))
    assert.equal(await stepOf(), 'closed')
    await codeOf(browser, 'PUT', PATH, choose())
    assert.equal(await stepOf(), 'done')
  })

  test('follow each other when two administrators save together', async ({ client, assert }) => {
    const { browser, provider } = await setup(client)
    const outside = { isGadiaAllowed: false, providerIds: [provider.id] }
    const [one, other] = [
      choose({ pupil: outside, guardian: outside }),
      choose({ teacher: outside, supervisor: outside }),
    ]
    const codes = await Promise.all([
      codeOf(browser, 'PUT', PATH, one),
      codeOf(browser, 'PUT', PATH, other),
    ])
    assert.deepEqual(codes, [null, null])
    const { spaces } = await dataOf(browser, 'GET', PATH)
    const saved = spaces.map(({ role, isGadiaAllowed, providerIds, message }: SpaceChoice) => ({
      ...{ role, isGadiaAllowed, providerIds, message },
    }))
    assert.deepInclude([one.spaces, other.spaces], saved)
  })

  test('log only the spaces that changed', async ({ client, assert }) => {
    const { browser, provider } = await setup(client)
    const choice = choose({
      guardian: { providerIds: [provider.id] },
      pupil: { isGadiaAllowed: false },
    })
    await codeOf(browser, 'PUT', PATH, choice)
    await codeOf(browser, 'PUT', PATH, choice)
    const events = await SecurityEvent.query().where('kind', 'sign_in_methods_changed')
    assert.sameMembers(
      events.map(({ detail }) => detail),
      ['pupil closed', `guardian gadia ${provider.id}`]
    )
    const written = { isGadiaAllowed: false, message: 'Ouverture lundi' }
    await codeOf(browser, 'PUT', PATH, {
      spaces: choice.spaces.map((one) => (one.role === 'pupil' ? { ...one, ...written } : one)),
    })
    const after = await SecurityEvent.query().where('kind', 'sign_in_methods_changed')
    assert.lengthOf(after, 3)
  })

  test('tell the sign-in page only what it offers', async ({ client, assert }) => {
    const { browser, provider } = await setup(client)
    await createProvider({ name: 'Unused' })
    const visitor = new TestBrowser(client)
    assert.deepEqual(await dataOf(visitor, 'GET', '/api/auth/methods'), {
      ...{ isGadiaOpen: true, providers: [] },
    })
    const outside = { isGadiaAllowed: false, providerIds: [provider.id] }
    const all = Object.fromEntries(
      SPACES.filter((role) => role !== 'admin').map((role) => [role, outside])
    )
    await codeOf(browser, 'PUT', PATH, choose(all))
    assert.deepEqual(await dataOf(visitor, 'GET', '/api/auth/methods'), {
      ...{ isGadiaOpen: false, providers: [{ id: provider.id, name: 'Mon ENT' }] },
    })
  })
})
