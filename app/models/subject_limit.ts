import { SubjectLimitSchema } from '#database/schema'

/**
 * How much of a subject the same pupils have in a day. A class can have its own
 * limit, or none at all when both values are empty.
 */
export default class SubjectLimit extends SubjectLimitSchema {}
