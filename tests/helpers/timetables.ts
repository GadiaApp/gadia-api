import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import Lesson from '#models/lesson'
import SchoolYear from '#models/school_year'
import { findCourse } from '#tests/helpers/courses'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import type { TestBrowser } from '#tests/helpers/browser'
import { codeOf, dataOf } from '#tests/helpers/requests'

const MORNING = [480, 540, 610, 670]
const AFTERNOON = [810, 870]

/**
 * Six slots of 55 minutes from Monday to Friday, which count for an hour. The
 * lunch break comes after the fourth one.
 */
export const SLOTS = [1, 2, 3, 4, 5].flatMap((weekday) =>
  [...MORNING, ...AFTERNOON].map((startMinute) => ({
    weekday,
    startMinute,
    endMinute: startMinute + 55,
    countedMinutes: 60,
    hasBreakAfter: startMinute === 670,
    hasRecessAfter: false,
  }))
)

export const mondayAfter = (day: string, weeks: number) =>
  DateTime.fromISO(day).plus({ weeks }).toISODate()!

/**
 * The reference school with its hours, a draft and the course of Mrs Martin,
 * which lasts four hours. Someone of the management is signed in.
 */
export async function createDraft(client: ApiClient) {
  const school = await createFamilies()
  const { person: manager, browser } = await signInStaff(client, 'management')
  const yearId = school.classB.schoolYearId
  const year = `/api/years/${yearId}`
  const course = await findCourse(school.classB.id, 'Mathématiques')
  await course.merge({ weeklyMinutes: 240 }).save()
  await dataOf(browser, 'PUT', `${year}/slots`, { version: 1, slots: SLOTS })
  const { id } = await dataOf(browser, 'POST', `${year}/timetables`, { name: 'Rentrée' })
  const url = `/api/timetables/${id}`
  const split = (lessons: object[], courseIds = [course.id]) =>
    codeOf(browser, 'POST', `${url}/lessons`, { courseIds, lessons })
  const read = (from = id) => dataOf(browser, 'GET', `/api/timetables/${from}/lessons`)
  const list = async () => {
    const { lessons } = await read()
    return lessons
  }
  return { ...school, manager, browser, year, yearId, course, id, url, split, read, list }
}

export const HOUR = { count: 1, slotCount: 1, countedMinutes: 60, weeks: 'all' }

/**
 * Places a lesson on Monday and locks it, without the routes
 */
export async function placeLesson(id: string, startMinute: number, endMinute: number) {
  const lesson = await Lesson.findOrFail(id)
  return lesson.merge({ weekday: 1, startMinute, endMinute, isLocked: true }).save()
}

export const createNextYear = () =>
  SchoolYear.create({ name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' })

/**
 * Places lessons of a draft, then publishes it after the check that a person
 * would read. Returns the refusal, or null.
 */
export async function publishDraft(
  browser: TestBrowser,
  timetableId: string,
  places: { id: string; weekday: number; startMinute: number; week?: string }[] = []
) {
  const url = `/api/timetables/${timetableId}`
  if (places.length > 0) {
    const { lessons } = await dataOf(browser, 'GET', `${url}/lessons`)
    const versions = new Map(lessons.map(({ id, version }: any) => [id, version]))
    const moves = places.map(({ id, ...place }) => ({ id, version: versions.get(id), place }))
    await dataOf(browser, 'POST', `${url}/moves`, { moves })
  }
  const { digest } = await dataOf(browser, 'GET', `${url}/publication`)
  return codeOf(browser, 'POST', `${url}/publication`, { digest })
}
