import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { Action, Grant } from '#contracts/rights'
import type Occurrence from '#models/occurrence'
import { schoolTime } from '#services/calendar'
import FamilyService from '#services/family_service'
import { isLent } from '#services/lasting_gain'
import RightsService, { type Rights } from '#services/rights_service'

/**
 * How long a list that stayed on a device without a network can still come
 */
const LATE_FOR_DAYS = 7

const ACTIVE = (table: string) =>
  `${table}.starts_on <= :day and (${table}.ends_on is null or ${table}.ends_on >= :day)`

/**
 * A lesson can have groups of its own, chosen by whoever builds the timetable: they
 * never add pupils to those of the course. A pupil who was noted stays in the lesson,
 * whatever becomes of their class or of the course.
 */
const CALLED = `
  select id, min(joined_on)::text as "joinedOn" from (
  select e.pupil_id as id, e.starts_on as joined_on
  from occurrence_groups og join enrolments e on e.group_id = og.group_id and ${ACTIVE('e')}
  where og.occurrence_id = :lesson and exists (
    select from course_groups cg join enrolments ce on ce.group_id = cg.group_id
    where cg.course_id = :course and ce.pupil_id = e.pupil_id and ${ACTIVE('ce')})
  union all
  select a.pupil_id, null
  from attendances a join roll_calls r on r.id = a.roll_call_id
  where r.occurrence_id = :lesson) called
  group by id`

export interface Called {
  id: string

  /**
   * First day in the classes or groups of the lesson, or null for a noted pupil who is
   * not there any more
   */
  joinedOn: string | null
}

export interface Reach {
  /**
   * The pupils that the person can call in this lesson, with the right that allows it
   */
  pupils: Map<string, Called & { grant: Grant }>

  /**
   * Nobody of the lesson is missing
   */
  isWhole: boolean

  /**
   * The rights that were really used
   */
  grants: Grant[]

  /**
   * Those whom a colleague has to note
   */
  relatives: Set<string>
}

/**
 * Tells who gives this lesson with this right, on this day: their own lesson, one that they give
 * instead of somebody else, or the one of who lent them the right. A substitute has nothing
 * to see in a cancelled lesson.
 */
const isGivenOn =
  ({ teachers, heldOn, isCancelled, hasOwnTeachers }: Occurrence, day: string) =>
  ({ scope, personId }: Grant) =>
    scope.kind === 'taught' &&
    heldOn === day &&
    !(isCancelled && hasOwnTeachers) &&
    teachers.some(({ id }) => id === personId)

/** The same right, of the same person, lent by the same one or by nobody */
const isLike = (one: Grant) => (other: Grant) =>
  one.personId === other.personId &&
  one.lentBy === other.lentBy &&
  one.scope.kind === other.scope.kind

export const isOwnLesson = (grant: Grant) => grant.scope.kind === 'taught' && !isLent(grant)

/**
 * The right that calls the pupils of a lesson: the past asks for another one.
 */
export const callingRight = ({ heldOn }: Occurrence): Action =>
  heldOn < schoolTime().day ? 'attendance.correct' : 'attendance.call'

/**
 * Lists the pupils of a lesson that a person can call, or null when the lesson is out of
 * reach. A teacher has all those of their lessons, on the day itself. The school life and the
 * management have those of their levels, on any day.
 *
 * With a right of the school, or a lent one, nobody notes their own family.
 */
export async function reachOf(
  lesson: Occurrence,
  rights: Rights,
  client: QueryClientContract,
  action = callingRight(lesson)
): Promise<Reach | null> {
  const isGiven = isGivenOn(lesson, schoolTime().day)
  const covering = rights
    .of(action)
    .filter((grant) => grant.scope.kind === 'school' || isGiven(grant))
  return reachWith(covering, lesson, rights, client)
}

/**
 * What the teacher of a past lesson can still send: the list that they made on the day, on a
 * device without a network. It opens nothing to read. The right must have been theirs on the day
 * of the lesson, and still be: a loan that begins later opens nothing of the past.
 */
export async function lateReachOf(
  lesson: Occurrence,
  rights: Rights,
  client: QueryClientContract
): Promise<Reach | null> {
  const { day } = schoolTime()
  const last = DateTime.fromISO(lesson.heldOn).plus({ days: LATE_FOR_DAYS }).toISODate()!
  if (day <= lesson.heldOn || day > last) return null
  const former = await new RightsService().load(rights.personId, lesson.heldOn, client)
  const isGiven = isGivenOn(lesson, lesson.heldOn)
  const covering = rights
    .of('attendance.call')
    .filter((grant) => isGiven(grant) && former.of('attendance.call').some(isLike(grant)))
  return reachWith(covering, lesson, rights, client)
}

async function reachWith(
  grants: Grant[],
  lesson: Occurrence,
  rights: Rights,
  client: QueryClientContract
): Promise<Reach | null> {
  const bindings = { lesson: lesson.id, course: lesson.courseId, day: lesson.heldOn }
  const { rows }: { rows: Called[] } = await client.rawQuery(CALLED, bindings)
  const covering = grants.toSorted(
    (one, other) => Number(isOwnLesson(other)) - Number(isOwnLesson(one))
  )

  const pupils: Reach['pupils'] = new Map()
  for (const grant of covering) {
    const left = rows.filter(({ id }) => !pupils.has(id))
    const reached =
      grant.scope.kind === 'taught'
        ? new Set(left.map(({ id }) => id))
        : await rights.explainEach(
            grant.action,
            left.map(({ id }) => id),
            client,
            (one) => one === grant
          )
    for (const one of left) if (reached.has(one.id)) pupils.set(one.id, { ...one, grant })
  }
  const isEverywhere = covering.some(
    ({ scope }) => scope.kind === 'taught' || (scope.kind === 'school' && scope.levelIds === null)
  )
  if (pupils.size === 0 && !isEverywhere) return null

  const used = new Set([...pupils.values()].map(({ grant }) => grant))
  const family = [...used].every(isOwnLesson)
    ? new Set<string>()
    : await new FamilyService(client).relativesOf(rights.personId)
  return {
    pupils,
    isWhole: pupils.size === rows.length,
    grants: used.size > 0 ? [...used] : covering.slice(0, 1),
    relatives: new Set(
      [...pupils.values()]
        .filter(
          ({ id, grant }) => !isOwnLesson(grant) && (family.has(id) || id === rights.personId)
        )
        .map(({ id }) => id)
    ),
  }
}
