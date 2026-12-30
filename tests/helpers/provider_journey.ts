import type { ApiClient } from '@japa/api-client'
import type { TestContext } from '@japa/runner/core'
import db from '@adonisjs/lucid/services/db'
import { SERVER } from '#contracts/logs'
import IdentityProvider from '#models/identity_provider'
import IdentityProviders from '#services/sign_in_methods/identity_providers'
import { TestBrowser } from '#tests/helpers/browser'
import { startFakeProvider } from '#tests/helpers/fake_provider'

/**
 * A provider that is on, and what a browser does to come from it
 */
export async function openJourney(client: ApiClient, cleanup: TestContext['cleanup']) {
  const fake = await startFakeProvider()
  cleanup(() => fake.stop())
  const id = await db.transaction((trx) =>
    new IdentityProviders(SERVER, '2026-10-01', trx).create({ name: 'Mon ENT', ...fake.keys })
  )
  await IdentityProvider.query().where({ id }).update({ isActive: true })
  const start = `/api/auth/providers/${id}/start`
  const browser = new TestBrowser(client)

  const leave = async (from = browser, returnTo?: string, subject = 'paul') => {
    const search = returnTo === undefined ? '' : `?${new URLSearchParams({ returnTo })}`
    const url = await from.visit(start + search)
    return fake.signIn(url!, subject)
  }
  const signIn = async (from = browser, returnTo?: string, subject = 'paul') =>
    from.visit(await leave(from, returnTo, subject))
  return { fake, id, start, browser, leave, signIn }
}
