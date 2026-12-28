/**
 * What the family has said: nothing, a reason, or not enough for the school
 */
export const FAMILY_STATES = ['none', 'justified', 'asked'] as const
export type FamilyState = (typeof FAMILY_STATES)[number]

/**
 * What the school has decided. "open" waits for somebody.
 */
export const SCHOOL_STATES = ['open', 'accepted', 'refused'] as const
export type SchoolState = (typeof SCHOOL_STATES)[number]
