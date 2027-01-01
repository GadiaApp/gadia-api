import type { Role } from '#contracts/session'

/**
 * Where a session is: waiting for the code, stopped because the school opens no
 * space of the person in this way, waiting for a second step to be set up, or
 * fully open.
 */
export type SignInStep = 'code' | 'closed' | 'setup' | 'done'

/**
 * Time to give the code after the password
 */
export const CODE_WAIT = { minutes: 10 }

const PROTECTED_ROLES: Role[] = ['supervisor', 'school_life', 'management', 'admin']

/**
 * The roles include those behind a lent right: it gives the same power.
 */
export const needsSecondStep = (roles: Role[]) =>
  roles.some((role) => PROTECTED_ROLES.includes(role))

/**
 * The code comes first: before it, nothing is told about the spaces of the person.
 */
export function stepOf(
  isVerified: boolean,
  isProtected: boolean,
  roles: Role[],
  isClosed: boolean
): SignInStep {
  if (isProtected && !isVerified) return 'code'
  if (isClosed) return 'closed'
  return !isProtected && needsSecondStep(roles) ? 'setup' : 'done'
}

/**
 * A pupil has no phone at school: nothing is asked or offered
 */
export const canHaveSecondStep = (roles: Role[]) => roles.some((role) => role !== 'pupil')

/**
 * Time during which a password or a code counts as a proof
 */
export const PROOF_LIFETIME = { minutes: 10 }

/**
 * What a person gives to prove who they are. Somebody who only comes from a provider has
 * nothing else than a new sheet of the school: the provider does not ask who is there.
 */
export type Proof = 'code' | 'password' | 'printed_code'

/**
 * Changes that need a recent proof: whoever finds a computer left open cannot
 * make them. The server refuses to start when one of them does not exist.
 */
export const GRAVE_ROUTES = [
  'POST /api/account/mfa',
  'POST /api/account/mfa/confirm',
  'POST /api/account/mfa/backup-codes',
  'DELETE /api/account/mfa',
  'POST /api/account/recovery-email',
  'DELETE /api/account/recovery-email',
  'DELETE /api/people/:id/account/mfa',
  'POST /api/accounts/codes',
  'POST /api/people/:id/account/enable',
  'POST /api/pupils/:id/guardians',
  'PUT /api/pupils/:id/guardians/:guardianId',
  'POST /api/staff',
  'POST /api/staff/:id/end',
  'POST /api/delegations',
  'PUT /api/settings/rights/:key',
  'PUT /api/settings/sign-in',
  'POST /api/settings/identity-providers',
  'PUT /api/settings/identity-providers/:id',
  'POST /api/settings/identity-providers/check',
  'PUT /api/school',
  'PUT /api/school/logo',
  'DELETE /api/school/logo',
  'POST /api/imports',
  'POST /api/imports/:id/apply',
  'POST /api/years/:id/reset',
]
