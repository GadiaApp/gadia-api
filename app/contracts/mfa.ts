import type { Role } from '#contracts/session'

/**
 * Where a session is: waiting for the code, waiting for a second step to be set
 * up, or fully open.
 */
export type SignInStep = 'code' | 'setup' | 'done'

/**
 * Time to give the code after the password
 */
export const CODE_WAIT = { minutes: 10 }

const PROTECTED_ROLES: Role[] = ['school_life', 'management', 'admin']

/**
 * The roles include those behind a lent right: it gives the same power.
 */
export const needsSecondStep = (roles: Role[]) =>
  roles.some((role) => PROTECTED_ROLES.includes(role))

export function stepOf(isVerified: boolean, isProtected: boolean, roles: Role[]): SignInStep {
  if (isProtected) return isVerified ? 'done' : 'code'
  return needsSecondStep(roles) ? 'setup' : 'done'
}
