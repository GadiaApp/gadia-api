import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { AttendanceState, ExitPlace } from '#contracts/attendance'
import { isExempted } from '#services/absences/exempted'
import type { LessonOfPupil } from '#services/absences/periods'

export interface Days {
  from: string
  to: string
}

/**
 * A lesson in a few words
 */
export interface BriefLesson {
  id: string
  date: string
  startMinute: number
  endMinute: number
  subject: { id: string; name: string; shortName: string; colour: number }
}

const LESSON = `json_build_object('id', o.id, 'date', o.held_on, 'startMinute', o.start_minute,
  'endMinute', o.end_minute, 'subject', json_build_object('id', s.id, 'name', s.name,
    'shortName', s.short_name, 'colour', s.colour))`

/**
 * A study period looks like a lesson of a subject of its own
 */
const STUDY = `json_build_object('id', c.id, 'date', c.held_on, 'startMinute', c.start_minute,
  'endMinute', c.end_minute, 'subject', json_build_object('id', c.id, 'name', 'Permanence',
    'shortName', 'Perm', 'colour', 0))`

const NOTED = `
  select "pupilId", state, "lateMinutes", "exitTo", "exitMinute", "returnMinute", lesson, "isOut"
  from (
  select a.pupil_id as "pupilId", a.state, a.late_minutes as "lateMinutes", a.exit_to as "exitTo",
    a.exit_minute as "exitMinute", a.return_minute as "returnMinute", ${LESSON} as lesson,
    a.exit_to is not null and a.return_minute is null and not exists (
      select from attendances b join roll_calls br on br.id = b.roll_call_id
        join occurrences bo on bo.id = br.occurrence_id
      where b.pupil_id = a.pupil_id and bo.held_on = o.held_on and bo.start_minute > a.exit_minute
        and b.state <> 'absent') as "isOut"
  from occurrences o
    join subjects s on s.id = o.subject_id
    join roll_calls r on r.occurrence_id = o.id
    join attendances a on a.roll_call_id = r.id
  where o.held_on between :from and :to and not o.is_cancelled
    and (:pupils::uuid[] is null or a.pupil_id = any(:pupils))
    and (a.state <> 'present' or a.exit_to is not null)
    and not (a.state = 'absent' and ${isExempted('a.pupil_id')})
  union all
  select a.pupil_id, 'absent', null, null, null, null, ${STUDY}, false
  from study_calls c join study_attendances a on a.study_call_id = c.id
  where c.held_on between :from and :to and not a.is_present
    and (:pupils::uuid[] is null or a.pupil_id = any(:pupils))) noted
  order by lesson ->> 'date', cast(lesson ->> 'startMinute' as integer), "pupilId"`

interface MissedHours {
  pupilId: string
  heldOn: string
  startMinute: number
  endMinute: number
}

export interface NotedPupil {
  pupilId: string
  state: AttendanceState
  lateMinutes: number | null
  exitTo: ExitPlace | null
  exitMinute: number | null
  returnMinute: number | null
  lesson: BriefLesson

  /**
   * Went out, and nobody has seen them since
   */
  isOut: boolean
}

/**
 * Finds the lessons missed during an absence, among everything noted of the pupils
 */
export const missedDuring = (
  noted: NotedPupil[],
  { pupilId, heldOn, startMinute, endMinute }: MissedHours
): BriefLesson[] =>
  noted
    .filter(
      ({ state, lesson, ...one }) =>
        one.pupilId === pupilId &&
        state === 'absent' &&
        lesson.date === heldOn &&
        lesson.startMinute < endMinute &&
        startMinute < lesson.endMinute
    )
    .map(({ lesson }) => lesson)

/**
 * Lists what the roll calls have noted, but for those who were simply there. Without pupils,
 * those of the whole school.
 */
export async function listNoted(
  { from, to }: Days,
  pupilIds: string[] | null,
  client: QueryClientContract
): Promise<NotedPupil[]> {
  const { rows } = await client.rawQuery(NOTED, { from, to, pupils: pupilIds } as any)
  return rows
}

const ACTIVE = (table: string) =>
  `${table}.starts_on <= o.held_on and (${table}.ends_on is null or ${table}.ends_on >= o.held_on)`

const EXPECTED = `
  (select distinct on (e.pupil_id, o.id) e.pupil_id as "pupilId", ${LESSON} as lesson,
    case when a.state = 'absent' then 'absent' when a.state is null then 'unknown' else 'there' end
      as mark
  from occurrences o
    join subjects s on s.id = o.subject_id
    join occurrence_groups og on og.occurrence_id = o.id
    join enrolments e on e.group_id = og.group_id and ${ACTIVE('e')}
    left join roll_calls r on r.occurrence_id = o.id
    left join attendances a on a.roll_call_id = r.id and a.pupil_id = e.pupil_id
  where o.held_on = :day and not o.is_cancelled and o.start_minute <= :minute
    and e.pupil_id = any(:pupils) and not ${isExempted('e.pupil_id')}
    and exists (select from course_groups cg join enrolments ce on ce.group_id = cg.group_id
      where cg.course_id = o.course_id and ce.pupil_id = e.pupil_id and ${ACTIVE('ce')}))
  union all
  select a.pupil_id, ${STUDY}, case when a.is_present then 'there' else 'absent' end
  from study_calls c join study_attendances a on a.study_call_id = c.id
  where c.held_on = :day and c.start_minute <= :minute and a.pupil_id = any(:pupils)`

export type ExpectedLesson = LessonOfPupil & { pupilId: string; lesson: BriefLesson }

/**
 * Lists the lessons where these pupils had to be on a day, until a minute, with what is known
 */
export async function listExpected(
  pupilIds: string[],
  day: string,
  minute: number,
  client: QueryClientContract
): Promise<ExpectedLesson[]> {
  if (pupilIds.length === 0) return []
  const { rows } = await client.rawQuery(EXPECTED, { day, minute, pupils: pupilIds } as any)
  return rows.map((row: Pick<ExpectedLesson, 'pupilId' | 'lesson' | 'mark'>) => {
    const { id, startMinute, endMinute } = row.lesson
    return { ...row, id, startMinute, endMinute }
  })
}
