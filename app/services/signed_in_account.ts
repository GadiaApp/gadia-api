import type { SignInStep } from '#contracts/mfa'
import type { Role } from '#contracts/session'
import type Account from '#models/account'
import Person from '#models/person'

/**
 * What the pages show about a session. Whoever has only typed a password learns
 * nothing about the person: it may be stolen.
 */
export type DescribedSession =
  | { step: 'code' }
  | { step: 'setup'; firstName: string }
  | { step: 'done'; login: string; firstName: string; lastName: string; roles: Role[] }

export async function describeSession(
  { personId, login }: Account,
  roles: Role[],
  step: SignInStep
): Promise<DescribedSession> {
  if (step === 'code') return { step }
  const { firstName, lastName, usageName } = await Person.findOrFail(personId)
  if (step === 'setup') return { step, firstName }
  return { step, login, firstName, lastName: usageName || lastName, roles }
}
