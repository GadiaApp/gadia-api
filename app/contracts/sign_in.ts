import type { Role } from '#contracts/session'

/**
 * Each role opens a space, that the school can leave to Gadia accounts, to
 * identity providers, to both, or close
 */
export const SPACES = [
  'pupil',
  'guardian',
  'teacher',
  'supervisor',
  'school_life',
  'management',
  'admin',
] as const satisfies readonly Role[]

/**
 * How a person comes in. "any" is for what has no session, such as a calendar:
 * a space only has to be open to somebody.
 */
export type Entry = { kind: 'gadia' } | { kind: 'provider'; providerId: string } | { kind: 'any' }

export const GADIA: Entry = { kind: 'gadia' }
export const ANY_ENTRY: Entry = { kind: 'any' }

/**
 * A space that the session does not open, and how to get in
 */
export interface Elsewhere {
  role: Role
  isGadiaAllowed: boolean
  providers: { id: string; name: string }[]

  /**
   * What the school says to those who find it closed
   */
  message: string | null
}
