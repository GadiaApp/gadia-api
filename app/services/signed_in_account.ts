import type { SignInStep } from '#contracts/mfa'
import { type Action, isWorkRole } from '#contracts/rights'
import type { Role } from '#contracts/session'
import type { Elsewhere } from '#contracts/sign_in'
import type Account from '#models/account'
import Person from '#models/person'
import type Session from '#models/session'
import type { Rights } from '#services/rights_service'
import { describeElsewhere } from '#services/sign_in_methods/space_methods'

/**
 * What the pages show about a session. Whoever has only typed a password learns
 * nothing about the person: it may be stolen. The actions choose the menu, those
 * lent by a colleague included; each route still decides. "elsewhere" lists the
 * spaces of the person that this way in does not open.
 */
export type DescribedSession = {
  /**
   * Tells one session from another in the same browser: it can come from a provider, without any page
   */
  openedAt: string
} & (
  | { step: 'code' }
  | { step: 'closed'; elsewhere: Elsewhere[] }
  | { step: 'setup'; firstName: string }
  | {
      step: 'done'
      login: string
      firstName: string
      lastName: string
      roles: Role[]
      actions: Action[]
      canLend: boolean
      elsewhere: Elsewhere[]

      /**
       * Nobody has said yet whether this browser is on a personal device
       */
      asksDevice: boolean

      /**
       * The session ends after an hour without activity: the page must hide the person too
       */
      isShared: boolean
    }
)

export async function describeSession(
  { personId, login }: Account,
  rights: Rights,
  step: SignInStep,
  { isShared, createdAt }: Session,
  asksDevice: boolean
): Promise<DescribedSession> {
  const openedAt = createdAt.toUTC().toISO()!
  if (step === 'code') return { step, openedAt }
  const elsewhere = await describeElsewhere(rights.closedRoles)
  if (step === 'closed') return { step, openedAt, elsewhere }
  const { firstName, lastName, usageName } = await Person.findOrFail(personId)
  if (step === 'setup') return { step, openedAt, firstName }
  const { roles, actions } = rights
  const canLend = roles.some(isWorkRole)
  return {
    ...{ step, openedAt, login, firstName, lastName: usageName || lastName },
    ...{ roles, actions, canLend, elsewhere, asksDevice, isShared },
  }
}
