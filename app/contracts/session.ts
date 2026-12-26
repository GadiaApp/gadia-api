import { Duration } from 'luxon'

export type Role =
  | 'pupil'
  | 'guardian'
  | 'teacher'
  | 'supervisor'
  | 'school_life'
  | 'management'
  | 'admin'

export interface SessionLimits {
  /**
   * Longest time without any request
   */
  idle: Duration

  /**
   * Longest time since the session was opened
   */
  total: Duration
}

const FAMILY = {
  idle: Duration.fromObject({ days: 30 }),
  total: Duration.fromObject({ days: 180 }),
}
const TEACHER = { idle: Duration.fromObject({ days: 7 }), total: Duration.fromObject({ days: 30 }) }
const STAFF = { idle: Duration.fromObject({ hours: 12 }), total: Duration.fromObject({ days: 7 }) }
const SHARED = {
  idle: Duration.fromObject({ hours: 1 }),
  total: Duration.fromObject({ hours: 12 }),
}

export const LONGEST_SESSION: SessionLimits = FAMILY

const STAFF_ROLES: Role[] = ['supervisor', 'school_life', 'management', 'admin']

/**
 * Tells how long a session lasts. The strictest role decides, and a shared
 * computer is stricter than any role.
 */
export function sessionLimits(roles: Role[], isShared: boolean): SessionLimits {
  if (isShared) return SHARED
  if (roles.some((role) => STAFF_ROLES.includes(role))) return STAFF
  return roles.includes('teacher') ? TEACHER : FAMILY
}
