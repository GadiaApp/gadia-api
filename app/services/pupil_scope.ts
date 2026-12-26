import type { Grant } from '#contracts/rights'

/**
 * A part of a query, with the values of its question marks
 */
export interface Fragment {
  sql: string
  bindings: unknown[]
}

const ACTIVE = (table: string) =>
  `${table}.starts_on <= ? and (${table}.ends_on is null or ${table}.ends_on >= ?)`

/**
 * Keeps a pupil until the end of the school year, even one who has left, and
 * during the summer when a class waits for them.
 */
export const isFollowed = (pupil: string, day: string) => `exists (
  select from enrolments f join groups g on g.id = f.group_id
    join school_years y on y.id = g.school_year_id
  where f.pupil_id = ${pupil} and y.ends_on >= ${day})`

/**
 * Leaves out those who have never been here
 */
export const hasArrived = (pupil: string, day: string) =>
  `exists (select from enrolments a where a.pupil_id = ${pupil} and a.starts_on <= ${day})`

const YEAR_OF_GROUP = 'join school_years y on y.id = g.school_year_id'

/**
 * Lists the pupils that a right applies to. This is the only definition of the
 * scopes: it filters the lists, and decides on each pupil. A family only reads:
 * after a departure, no right to write may use its scopes.
 */
export function pupilsOf({ scope, personId }: Grant, day: string): Fragment {
  switch (scope.kind) {
    case 'self':
      return {
        sql: `select p.id as pupil_id from people p
          where p.id = ? and ${isFollowed('p.id', '?')} and ${hasArrived('p.id', '?')}`,
        bindings: [personId, day, day],
      }
    case 'children':
      return {
        sql: `select l.pupil_id from guardianships l
          where l.guardian_id = ? and l.access = any(?) and ${ACTIVE('l')}
            and ${isFollowed('l.pupil_id', '?')}`,
        bindings: [personId, scope.access, day, day, day],
      }
    case 'taught':
      return {
        sql: `select e.pupil_id from enrolments e
          join course_groups c on c.group_id = e.group_id
          join teachings t on t.course_id = c.course_id
          join groups g on g.id = e.group_id ${YEAR_OF_GROUP}
          where t.teacher_id = ? and ? between y.starts_on and y.ends_on
            and ${ACTIVE('t')} and ${ACTIVE('e')}`,
        bindings: [personId, day, day, day, day, day],
      }
    case 'school':
      if (scope.levelIds === null) {
        return { sql: 'select e.pupil_id from enrolments e', bindings: [] }
      }
      return {
        sql: `select e.pupil_id from enrolments e join groups g on g.id = e.group_id ${YEAR_OF_GROUP}
          where g.kind = 'class' and g.level_id = any(?)
            and y.ends_on >= ? and (e.ends_on is null or e.ends_on >= ?)`,
        bindings: [scope.levelIds, day, day],
      }
  }
}

const groupsOfEveryYear = (groups: string, levelIds: string[] | null, day: string): Fragment =>
  levelIds === null
    ? { sql: groups, bindings: [] }
    : { sql: `${groups} where y.ends_on >= ? and g.level_id = any(?)`, bindings: [day, levelIds] }

/**
 * Lists the classes and groups whose pupils can be listed. A pupil or a
 * guardian sees none of them, not even their own. Only the current year counts,
 * unless "everyYear" is given: whoever follows the whole school then sees all of
 * them, and a role limited to some levels sees those that are not over.
 */
export function groupsOf(
  { scope, personId }: Grant,
  day: string,
  everyYear = false
): Fragment | null {
  const current = `select g.id from groups g ${YEAR_OF_GROUP}`
  const inYear = '? between y.starts_on and y.ends_on'
  switch (scope.kind) {
    case 'self':
    case 'children':
      return null
    case 'taught':
      return {
        sql: `${current} join course_groups c on c.group_id = g.id
          join teachings t on t.course_id = c.course_id
          where t.teacher_id = ? and ${inYear} and ${ACTIVE('t')}`,
        bindings: [personId, day, day, day],
      }
    case 'school':
      if (everyYear) return groupsOfEveryYear(current, scope.levelIds, day)
      if (scope.levelIds === null) return { sql: `${current} where ${inYear}`, bindings: [day] }
      return {
        sql: `${current} where ${inYear} and g.level_id = any(?)`,
        bindings: [day, scope.levelIds],
      }
  }
}
