import type { ApiClient } from '@japa/api-client'
import { DateTime, Settings } from 'luxon'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Occurrence from '#models/occurrence'
import Room from '#models/room'
import Site from '#models/site'
import { createTeaching, findCourse } from '#tests/helpers/courses'
import { signInStaff } from '#tests/helpers/family'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { createDraft, HOUR, publishDraft } from '#tests/helpers/timetables'

export const MONDAY = '2026-10-05'

/**
 * Goes to another moment. The group puts the clock back after the test.
 */
export function goTo(moment: string) {
  const offset = DateTime.fromISO(moment, { zone: 'utc' }).toMillis() - Date.now()
  Settings.now = () => Date.now() + offset
}

/**
 * On Mondays, 2de B has maths at eight with Mrs Martin and English at nine with
 * Zoé. 1re A has sport at eight with Ali, and Spanish at ten with both classes.
 */
export async function publishDay(client: ApiClient) {
  const draft = await createDraft(client)
  const { classB, classOfPaul, yearId } = draft
  const zoe = await createPerson('Zoé', 'Leroy')
  const ali = await createPerson('Ali', 'Morel')
  const ines = await createPerson('Inès', 'Roy')
  const dates = { startsOn: '2026-09-01' }
  await createTeaching({ teacherId: zoe.id, groupId: classB.id, subject: 'Anglais', ...dates })
  await createTeaching({ teacherId: ali.id, groupId: classOfPaul.id, subject: 'EPS', ...dates })
  await createTeaching({
    teacherId: ines.id,
    groupId: classOfPaul.id,
    subject: 'Espagnol',
    ...dates,
  })
  const english = await findCourse(classB.id, 'Anglais')
  const sport = await findCourse(classOfPaul.id, 'EPS')
  const spanish = await findCourse(classOfPaul.id, 'Espagnol')
  await spanish.related('groups').attach({ [classB.id]: { school_year_id: yearId } })
  await draft.split([HOUR], [draft.course.id, english.id, sport.id, spanish.id])
  const drawn = await draft.list()
  const find = (courseId: string) => drawn.find((one: any) => one.courseId === courseId).id
  await publishDraft(draft.browser, draft.id, [
    { id: find(draft.course.id), weekday: 1, startMinute: 480 },
    { id: find(english.id), weekday: 1, startMinute: 540 },
    { id: find(sport.id), weekday: 1, startMinute: 480 },
    { id: find(spanish.id), weekday: 1, startMinute: 610 },
  ])
  const lessonOf = (courseId: string, day = MONDAY) =>
    Occurrence.query().where({ courseId, plannedOn: day }).firstOrFail()
  const school = await signInStaff(client, 'school_life')
  const act = async (
    method: 'PUT' | 'POST',
    { id }: { id: string },
    path: string,
    values: object = {},
    browser = school.browser
  ) => {
    const { version } = await Occurrence.findOrFail(id)
    const body = { version, isUrgent: false, ...values }
    return codeOf(browser, method, `/api/occurrences/${id}/${path}`, body)
  }
  const readDay = (day = MONDAY) => dataOf(school.browser, 'GET', `/api/days/${day}`)
  const declare = async (teacherId: string, values: object = {}) => {
    const { ids } = await dataOf(school.browser, 'POST', '/api/teacher-absences', {
      teacherIds: [teacherId],
      startsOn: MONDAY,
      startMinute: 480,
      endsOn: MONDAY,
      endMinute: 1020,
      ...values,
    })
    return { id: ids[0] as string }
  }
  const declareOuting = () =>
    dataOf(school.browser, 'POST', '/api/group-absences', {
      groupId: classB.id,
      startsOn: MONDAY,
      startMinute: 610,
      endsOn: MONDAY,
      endMinute: 720,
      isUrgent: true,
    })
  const courses = { maths: draft.course, english, sport, spanish }
  return {
    ...draft,
    zoe,
    ali,
    ines,
    courses,
    lessonOf,
    school,
    act,
    readDay,
    declare,
    declareOuting,
  }
}

export async function createRoom(name: string) {
  const site = (await Site.first()) ?? (await Site.create({ name: 'Principal' }))
  return Room.create({ siteId: site.id, name })
}

export async function addGroup(yearId: string, name: string, pupilIds: string[]) {
  const group = await Group.create({ schoolYearId: yearId, kind: 'group', name })
  for (const pupilId of pupilIds) {
    const link = { pupilId, groupId: group.id, kind: 'group' as const }
    await Enrolment.create({ ...link, startsOn: '2026-09-01' })
  }
  return group
}
