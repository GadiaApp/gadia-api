import type { SignInStep } from '#contracts/mfa'
import { type Action, isWorkRole } from '#contracts/rights'
import type { Role } from '#contracts/session'
import type Account from '#models/account'
import Person from '#models/person'
import type { Rights } from '#services/rights_service'

/**
 * What the pages show about a session. Whoever has only typed a password learns
 * nothing about the person: it may be stolen. The actions choose the menu, those
 * lent by a colleague included; each route still decides.
 */
export type DescribedSession =
  | { step: 'code' }
  | { step: 'setup'; firstName: string }
  | {
      step: 'done'
      login: string
      firstName: string
      lastName: string
      roles: Role[]
      actions: Action[]
      canLend: boolean
    }

export async function describeSession(
  { personId, login }: Account,
  rights: Rights,
  step: SignInStep
): Promise<DescribedSession> {
  if (step === 'code') return { step }
  const { firstName, lastName, usageName } = await Person.findOrFail(personId)
  if (step === 'setup') return { step, firstName }
  const { roles, actions } = rights
  const canLend = roles.some(isWorkRole)
  return { step, login, firstName, lastName: usageName || lastName, roles, actions, canLend }
}
