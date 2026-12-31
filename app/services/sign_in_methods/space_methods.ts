import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { Role } from '#contracts/session'
import { type Elsewhere, type Entry, SPACES } from '#contracts/sign_in'

/**
 * Lists the ways into each space. Without any choice of the school, a Gadia
 * account opens it. Administrators always keep theirs: a provider that fails would
 * otherwise leave nobody to repair the settings.
 */
export async function readSpaces(
  client: QueryClientContract = db.connection()
): Promise<Elsewhere[]> {
  const { rows } = await client.rawQuery(`
    select space_settings.role, is_gadia_allowed, message, null as id, null as name
      from space_settings
    union all select space_providers.role, null, null, identity_providers.id, identity_providers.name
      from space_providers
      join identity_providers on identity_providers.id = provider_id and is_active
    order by name nulls first
  `)
  return SPACES.map((role) => {
    const own = rows.filter((row: { role: Role }) => row.role === role)
    const settings = own.find((row: { id: string | null }) => row.id === null)
    const providers = own.filter((row: { id: string | null }) => row.id !== null)
    return {
      role,
      isGadiaAllowed: role === 'admin' || (settings?.is_gadia_allowed ?? true),
      providers: providers.map(({ id, name }: { id: string; name: string }) => ({ id, name })),
      message: settings?.message ?? null,
    }
  })
}

function opens({ isGadiaAllowed, providers }: Elsewhere, entry: Entry): boolean {
  if (entry.kind === 'gadia') return isGadiaAllowed
  if (entry.kind === 'any') return isGadiaAllowed || providers.length > 0
  return providers.some(({ id }) => id === entry.providerId)
}

/**
 * Lists the roles whose space is open to those who come in this way. It is read
 * again for each request: a change of the school applies at once.
 */
export async function openRoles(entry: Entry, client?: QueryClientContract): Promise<Set<Role>> {
  const spaces = await readSpaces(client)
  return new Set(spaces.filter((space) => opens(space, entry)).map(({ role }) => role))
}

export async function describeElsewhere(
  roles: Role[],
  client?: QueryClientContract
): Promise<Elsewhere[]> {
  if (roles.length === 0) return []
  const spaces = await readSpaces(client)
  return spaces.filter(({ role }) => roles.includes(role))
}

export interface OpenWays {
  isGadiaOpen: boolean
  providers: { id: string; name: string }[]
}

/**
 * Tells what opens at least one space among these. Somebody without any role keeps the usual way.
 */
export function waysInto(roles: Role[], spaces: Elsewhere[]): OpenWays {
  const own = spaces.filter(({ role }) => roles.includes(role))
  const providers = new Map(own.flatMap((space) => space.providers).map((one) => [one.id, one]))
  return {
    isGadiaOpen: own.length === 0 || own.some(({ isGadiaAllowed }) => isGadiaAllowed),
    providers: [...providers.values()],
  }
}
