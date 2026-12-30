import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { Role } from '#contracts/session'
import ExternalIdentity from '#models/external_identity'
import IdentityProvider from '#models/identity_provider'

/**
 * Creates a provider that nobody can reach
 */
export function createProvider(values: Partial<IdentityProvider> = {}) {
  const name = values.name ?? 'Mon ENT'
  return IdentityProvider.create({
    name,
    issuer: `https://${encodeURIComponent(name).toLowerCase()}.example.org`,
    clientId: 'gadia',
    clientSecret: 'unreadable',
    secretSavedAt: DateTime.now(),
    isActive: true,
    ...values,
  })
}

/**
 * Chooses the only ways into a space
 */
export async function openSpace(
  role: Role,
  isGadiaAllowed: boolean,
  providerIds: string[] = [],
  message: string | null = null
) {
  await db.from('space_providers').where({ role }).delete()
  await db.from('space_settings').where({ role }).delete()
  await db.table('space_settings').insert({ role, is_gadia_allowed: isGadiaAllowed, message })
  for (const id of providerIds) {
    await db.table('space_providers').insert({ role, provider_id: id })
  }
}

export function linkAccount(accountId: string, providerId: string, subject: string = accountId) {
  return ExternalIdentity.create({ accountId, providerId, subject })
}
