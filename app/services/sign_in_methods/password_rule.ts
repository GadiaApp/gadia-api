import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { GADIA } from '#contracts/sign_in'
import { PasswordNotAllowed } from '#exceptions/sign_in_exceptions'
import { today } from '#services/calendar'
import { rolesOf } from '#services/role_service'
import { openRoles } from '#services/sign_in_methods/space_methods'

/**
 * Tells whether a password would open something: the school can leave every space of a
 * person to a provider. Somebody without any role keeps the usual way.
 */
export async function canHavePassword(
  personId: string,
  day: string = today(),
  client?: QueryClientContract
): Promise<boolean> {
  const held = await rolesOf(personId, day, client)
  const open = await openRoles(GADIA, client)
  return held.length === 0 || held.some(({ role }) => open.has(role))
}

export async function refuseUselessPassword(personId: string, client?: QueryClientContract) {
  if (!(await canHavePassword(personId, undefined, client))) throw new PasswordNotAllowed()
}
