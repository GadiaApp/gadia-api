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

const YEAR_OF_GROUP = 'join school_years y on y.id = g.school_year_id'

/**
 * Lists the pupils that a right applies to. This is the only definition of the
 * scopes: it filters the lists, and decides on each pupil.
 */
export function pupilsOf({ scope, personId }: Grant, day: string): Fragment {
  switch (scope.kind) {
    case 'self':
      return {
        sql: `select e.pupil_id from enrolments e join groups g on g.id = e.group_id ${YEAR_OF_GROUP}
          where e.pupil_id = ? and ? between y.starts_on and y.ends_on and ${ACTIVE('e')}`,
        bindings: [personId, day, day, day],
      }
    case 'children':
      return {
        sql: `select l.pupil_id from guardianships l
          where l.guardian_id = ? and l.access = any(?) and ${ACTIVE('l')}`,
        bindings: [personId, scope.access, day, day],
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
