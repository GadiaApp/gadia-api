import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import type { ApiClient } from '@japa/api-client'
import Level from '#models/level'
import { goTo, MONDAY, publishDay } from '#tests/helpers/days'
import type { TestBrowser } from '#tests/helpers/browser'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { renewSession, signInAs } from '#tests/helpers/signed_in'

export const at = (hour: string, day = MONDAY) => goTo(`${day}T${hour}:00Z`)

/**
 * A Monday at ten past eight: Mrs Martin has just begun her lesson of maths in 2de B,
 * with her daughter Léa and Nina.
 */
export async function openRollCall(client: ApiClient, hour = '08:10') {
  const day = await publishDay(client)
  const maths = await day.lessonOf(day.courses.maths.id)
  at(hour)
  const teacher = await signInAs(client, day.martin.id)
  await renewSession(client, day.school.browser, day.school.person.id)
  await renewSession(client, day.browser, day.manager.id)
  const read = (browser: TestBrowser = teacher, id = maths.id) =>
    dataOf(browser, 'GET', `/api/occurrences/${id}/roll-call`)
  const statesOf = async (browser?: TestBrowser, id?: string) => {
    const { pupils } = await read(browser, id)
    return Object.fromEntries(
      pupils.map(({ firstName, attendance }: any) => [firstName, attendance?.state ?? null])
    )
  }
  return { ...day, maths, teacher, read, statesOf }
}

export type RollCallDay = Awaited<ReturnType<typeof openRollCall>>

/**
 * What a teacher sends: everybody is there, but those of "states"
 */
export const entry = (pupilId: string, state = 'present', values: object = {}) => ({
  pupilId,
  state,
  seen: 0,
  lateMinutes: state === 'late' ? 10 : null,
  exit: null,
  ...values,
})

export const sending = (pupils: object[], id = randomUUID()) => ({
  id,
  deviceTime: DateTime.now().toISO()!,
  pupils,
})

export const finish = (browser: TestBrowser, lessonId: string, body: object) =>
  dataOf(browser, 'PUT', `/api/occurrences/${lessonId}/roll-call`, body)

export const refusalOf = (browser: TestBrowser, lessonId: string, body: object) =>
  codeOf(browser, 'PUT', `/api/occurrences/${lessonId}/roll-call`, body)

/**
 * 2de B and 1re A get their own level
 */
export async function separateLevels({ classB, classOfPaul }: RollCallDay) {
  const [second, first] = await Level.createMany([
    { name: '2de', position: 11 },
    { name: '1re', position: 12 },
  ])
  await classB.merge({ levelId: second.id }).save()
  await classOfPaul.merge({ levelId: first.id }).save()
  return { second, first }
}
