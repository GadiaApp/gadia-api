/**
 * Courses that a row "o" of the occurrences gives. A lesson that took the pupils of another one
 * also gives its course.
 */
const COURSES = `(select o.course_id union all
  select r.course_id from occurrences r where r.replaced_by_id = o.id)`

/**
 * Condition of SQL, for a row "o" of the occurrences: the lesson is given by somebody, or to
 * somebody, that its course does not name. An extra lesson has no course.
 */
export const isGivenByHand = '(o.has_own_teachers or o.has_own_groups or o.is_extra)'

/**
 * Condition of SQL, for a row "o" of the occurrences: this pupil has to come to the lesson. A
 * lesson can have groups of its own, chosen by whoever builds the timetable: they never add pupils
 * to those of the course. Only somebody who can change the lessons of these pupils adds them to
 * another one, or to an extra one.
 */
export const isExpected = (pupil: string, day = 'o.held_on') => `(o.is_extra or exists (
  select from course_groups cg join enrolments ce on ce.group_id = cg.group_id
  where cg.course_id in ${COURSES} and ce.pupil_id = ${pupil}
    and ce.starts_on <= ${day} and (ce.ends_on is null or ce.ends_on >= ${day})))`

/**
 * Condition of SQL, for a row "o" of the occurrences: its course names this group
 */
export const isGroupExpected = (group: string) => `(o.is_extra or exists (
  select from course_groups cg where cg.course_id in ${COURSES} and cg.group_id = ${group}))`
