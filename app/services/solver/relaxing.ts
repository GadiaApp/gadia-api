import type { LimitKind } from '#models/load_limit'
import type { ProblemSource } from '#services/solver/draft_problem'

/**
 * Rules that a school can set aside for one calculation, a family at a time:
 *
 * - hours: when somebody or a room is never there, earliest and latest hours
 * - days: how much a day or a half-day can hold
 * - half_days: free and worked half-days
 * - subjects: limits of a subject in a day, and gaps between two subjects
 * - links: what lessons owe each other
 * - lunch, recess
 * - room_size: rooms with fewer seats than pupils
 */
export const RULE_FAMILIES = [
  'hours',
  'days',
  'half_days',
  'subjects',
  'links',
  'lunch',
  'recess',
  'room_size',
] as const

export type RuleFamily = (typeof RULE_FAMILIES)[number]

const FAMILY_OF: Record<LimitKind, RuleFamily> = {
  day_minutes: 'days',
  half_day_minutes: 'days',
  day_span: 'days',
  first_start: 'hours',
  last_end: 'hours',
  free_half_days: 'half_days',
  worked_half_days: 'half_days',
}

/**
 * Families behind each rule of the solver. The others are never set aside: nobody can
 * be in two places.
 */
const FAMILIES_OF_RULES: Record<string, RuleFamily[]> = {
  teacher_unavailable: ['hours'],
  group_unavailable: ['hours'],
  room_unavailable: ['hours'],
  daily_load_exceeded: ['days'],
  daily_span_exceeded: ['days'],
  too_many_half_days: ['half_days'],
  course_day_limit: ['subjects'],
  day_limit_exceeded: ['subjects'],
  relation_broken: ['subjects', 'links'],
  alignment_broken: ['links'],
  sequence_broken: ['links'],
  missing_lunch: ['lunch'],
  crosses_recess: ['recess'],
  room_too_small: ['room_size'],
}

export const familiesOf = (rules: string[]) => {
  const found = new Set(rules.flatMap((rule) => FAMILIES_OF_RULES[rule] ?? []))
  return RULE_FAMILIES.filter((family) => found.has(family))
}

const HUGE_ROOM = 100_000

/**
 * Turns the rules of some families into wishes. The draft and the constraints of the
 * school stay as they are: what is broken is told with the result.
 */
export function relax(source: ProblemSource, families: RuleFamily[]): ProblemSource {
  if (families.length === 0) return source
  const { data, rooms } = source
  const { rules, links } = data
  const has = (family: RuleFamily) => families.includes(family)
  const loosen = <Rule extends { isRequired: boolean }>(list: Rule[], isLoose = true) =>
    isLoose ? list.map((rule) => ({ ...rule, isRequired: false })) : list
  return {
    ...source,
    rooms: has('room_size')
      ? rooms.map((room) => ({ ...room, capacity: room.capacity && HUGE_ROOM }))
      : rooms,
    data: {
      ...data,
      links: loosen(links, has('links')),
      rules: {
        ...rules,
        unavailabilities: loosen(rules.unavailabilities, has('hours')),
        limits: rules.limits.map((limit) =>
          has(FAMILY_OF[limit.kind]) ? { ...limit, isRequired: false } : limit
        ),
        subjectLimits: loosen(rules.subjectLimits, has('subjects')),
        gaps: loosen(rules.gaps, has('subjects')),
        lunch: rules.lunch && has('lunch') ? { ...rules.lunch, isRequired: false } : rules.lunch,
        protectsRecess: rules.protectsRecess && !has('recess'),
      },
    },
  }
}
