/**
 * What a person is for the school, now or in the next days
 */
export const PERSON_KINDS = ['pupil', 'guardian', 'staff'] as const
export type PersonKind = (typeof PERSON_KINDS)[number]

/**
 * State of an account, or "none" for a person without any
 */
export const ACCOUNT_STATES = ['none', 'pending', 'active', 'disabled'] as const
export type AccountState = (typeof ACCOUNT_STATES)[number]

export interface PeopleFilters {
  search?: string
  groupId?: string

  /**
   * Those placed in this year, and their guardians, whose account was never
   * activated
   */
  toActivateFor?: string
  kind?: PersonKind
  status?: AccountState
}
