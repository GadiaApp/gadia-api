import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'
import type Person from '#models/person'
import Session from '#models/session'
import ActivationService from '#services/activation_service'
import type { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { openJourney } from '#tests/helpers/provider_journey'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'
import { linkAccount, openSpace } from '#tests/helpers/spaces'

/**
 * Marc, a father who has a password, and who also comes from a provider
 */
async function setup(client: ApiClient, cleanup: TestContext['cleanup']) {
  const journey = await openJourney(client, cleanup)
  const school = await createFamilies()
  const direct = await signInAs(client, school.marc.id)
  const account = await Account.findByOrFail('personId', school.marc.id)
  const link = await linkAccount(account.id, journey.id, 'paul')
  await openSpace('guardian', true, [journey.id])
  await journey.signIn()
  const forgetPassword = () => account.merge({ passwordHash: null }).save()
  return { ...journey, ...school, direct, outside: journey.browser, account, link, forgetPassword }
}

const isIn = async (browser: TestBrowser) =>
  (await codeOf(browser, 'GET', '/api/auth/session')) === null

const pathOf = ({ id }: Person, link: ExternalIdentity) =>
  `/api/people/${id}/account/links/${link.id}`

test.group('Links of an account', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are shown with the spaces that they open', async ({ client, assert, cleanup }) => {
    const { direct, link, forgetPassword } = await setup(client, cleanup)
    const shown = await dataOf(direct, 'GET', '/api/account/links')
    assert.containsSubset(shown, {
      links: [{ id: link.id, provider: 'Mon ENT', opens: ['guardian'] }],
      hasPassword: true,
      canHavePassword: true,
    })
    assert.isString(shown.links[0].lastUsedAt)
    assert.notInclude(JSON.stringify(shown), 'subject')
    await openSpace('guardian', true)
    await forgetPassword()
    const later = await dataOf(direct, 'GET', '/api/account/links')
    assert.isEmpty(later.links[0].opens)
    assert.isFalse(later.hasPassword)
  })

  test('are removed by their owner, with their own sessions', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { direct, outside, account, link } = await setup(client, cleanup)
    assert.isNull(await codeOf(outside, 'DELETE', `/api/account/links/${link.id}`))
    assert.isFalse(outside.cookies.has('gadia_session'))
    assert.isTrue(await isIn(direct))
    assert.isEmpty(await ExternalIdentity.all())
    await account.refresh()
    assert.equal(account.status, 'active')
  })

  test('leave an account to activate when nothing else opens it', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { outside, id, account, link, forgetPassword } = await setup(client, cleanup)
    await forgetPassword()
    const second = await linkAccount(account.id, id, 'second')
    await Session.query().update({ provedAt: DateTime.now().toJSDate() })
    const statusAfter = async (one: ExternalIdentity) => {
      assert.isNull(await codeOf(outside, 'DELETE', `/api/account/links/${one.id}`))
      await account.refresh()
      return account.status
    }
    assert.equal(await statusAfter(second), 'active')
    assert.equal(await statusAfter(link), 'pending')
  })

  test('need a proof when nothing else opens the account', async ({ client, assert, cleanup }) => {
    const { outside, link, forgetPassword } = await setup(client, cleanup)
    await forgetPassword()
    const remove = () => codeOf(outside, 'DELETE', `/api/account/links/${link.id}`)
    assert.equal(await remove(), 'E_PROOF_REQUIRED')
    assert.lengthOf(await ExternalIdentity.all(), 1)
  })

  test('are not found on the account of somebody else', async ({ client, assert, cleanup }) => {
    const { remi, link } = await setup(client, cleanup)
    const other = await signInAs(client, remi.id)
    const own = await codeOf(other, 'DELETE', `/api/account/links/${link.id}`)
    assert.equal(own, 'E_LINK_NOT_FOUND')
    const { browser } = await signInStaff(client, 'school_life')
    assert.equal(await codeOf(browser, 'DELETE', pathOf(remi, link)), 'E_LINK_NOT_FOUND')
    assert.lengthOf(await ExternalIdentity.all(), 1)
  })

  test('are removed by the school, with all that could bring somebody back', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { direct, outside, marc, link, account } = await setup(client, cleanup)
    const recoveryEmailVerifiedAt = DateTime.now().minus({ days: 8 })
    await account.merge({ recoveryEmail: 'thief@example.org', recoveryEmailVerifiedAt }).save()
    const { browser, person } = await signInStaff(client, 'school_life')
    const before = await dataOf(browser, 'GET', `/api/people/${marc.id}`)
    assert.containsSubset(before.ways, {
      links: [{ id: link.id, provider: 'Mon ENT' }],
      hasPassword: true,
      lastUnlinked: null,
    })
    assert.isNull(await codeOf(browser, 'DELETE', pathOf(marc, link)))
    assert.deepEqual([await isIn(direct), await isIn(outside)], [false, false])
    const { ways } = await dataOf(browser, 'GET', `/api/people/${marc.id}`)
    assert.isEmpty(ways.links)
    await account.refresh()
    assert.containsSubset(account.$attributes, {
      ...{ status: 'pending', passwordHash: null, recoveryEmail: null },
    })
    assert.isEmpty(await db.from('known_devices').where('account_id', account.id))
    assert.equal(ways.lastUnlinked.by.id, person.id)
  })

  test('of a colleague are only for an administrator', async ({ client, assert, cleanup }) => {
    const { id, martin } = await setup(client, cleanup)
    await signInAs(client, martin.id)
    const { id: accountId } = await Account.findByOrFail('personId', martin.id)
    const link = await linkAccount(accountId, id, 'claire')
    const { browser: life } = await signInStaff(client, 'school_life')
    assert.equal(await codeOf(life, 'DELETE', pathOf(martin, link)), 'E_STAFF_ACCOUNT')
    const { ways } = await dataOf(life, 'GET', `/api/people/${martin.id}`)
    assert.isNull(ways)
    const { browser: admin } = await signInStaff(client, 'admin')
    assert.isNull(await codeOf(admin, 'DELETE', pathOf(martin, link)))
  })

  test('let a new sheet prove who is there', async ({ client, assert, cleanup }) => {
    const { outside, account, forgetPassword } = await setup(client, cleanup)
    await forgetPassword()
    const change = () => outside.send('POST', '/api/account/mfa')
    const refused = await change()
    assert.containsSubset(refused.body().error, {
      ...{ code: 'E_PROOF_REQUIRED', needs: 'printed_code' },
    })
    const [{ code }] = await new ActivationService().issue([account.id])
    const prove = (printedCode: string) =>
      codeOf(outside, 'POST', '/api/auth/proof', { printedCode })
    assert.equal(await prove('WRON-GWRO-NGWR'), 'E_WRONG_CODE')
    assert.isNull(await prove(code))
    const accepted = await change()
    assert.equal(accepted.status(), 200)
    await Session.query().update({ provedAt: DateTime.now().minus({ hours: 1 }).toJSDate() })
    assert.equal(await prove(code), 'E_WRONG_CODE')
    assert.lengthOf(await ExternalIdentity.all(), 1)
  })
})
