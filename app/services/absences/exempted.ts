/**
 * Condition of SQL, for a row "o" of the occurrences: this pupil does not have to come to the
 * lesson. It is then as if there was no lesson for them.
 */
export const isExempted = (pupil: string) => `exists (
  select from exemptions x
  where x.pupil_id = ${pupil} and x.subject_id = o.subject_id and not x.must_attend
    and o.held_on between x.starts_on and x.ends_on)`

/**
 * Condition of SQL, for a row of the occurrences: a class or a group of this pupil is out
 */
export const isGroupOut = (pupil: string, lesson: string) => `exists (
  select from group_absences ga join enrolments ge on ge.group_id = ga.group_id
  where ge.pupil_id = ${pupil} and ga.seen_until is null
    and ge.starts_on <= ${lesson}.held_on
    and (ge.ends_on is null or ge.ends_on >= ${lesson}.held_on)
    and (ga.starts_on, ga.start_minute) < (${lesson}.held_on, ${lesson}.end_minute)
    and (ga.ends_on, ga.end_minute) > (${lesson}.held_on, ${lesson}.start_minute))`
