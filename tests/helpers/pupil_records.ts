import type { ApiClient } from '@japa/api-client'
import IncidentKind from '#models/incident_kind'
import Measure from '#models/measure'
import NotebookEntry from '#models/notebook_entry'
import { openFamily } from '#tests/helpers/absent_pupil'
import type { TestBrowser } from '#tests/helpers/browser'
import { MONDAY } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { signInAs } from '#tests/helpers/signed_in'

export const FAMILY_RECORD = '/api/family/record'
export const REASON = 'Bavardages répétés pendant le cours'

/**
 * Monday morning at ten past eight. Mrs Martin teaches 2de B, with Nina and her own daughter Léa.
 * Nina has two parents who live apart, and an aunt who only follows. The management is signed in
 * too, and so is a supervisor.
 */
export async function openRecords(client: ApiClient) {
  const day = await openFamily(client)
  const kind = await IncidentKind.create({ name: 'Violence', position: 0 })
  const watcher = await signInStaff(client, 'supervisor')
  const pupil = await signInAs(client, day.nina.id)
  const { teacher, nina } = day
  const { browser: school } = day.school
  const manager = day.browser

  const punish = (values: object = {}, browser: TestBrowser = teacher) =>
    codeOf(browser, 'POST', '/api/punishments', {
      ...{ pupilId: nina.id, type: 'work', reason: REASON },
      ...values,
    })
  const prepare = (values: object = {}, browser: TestBrowser = school) =>
    codeOf(browser, 'POST', '/api/sanctions', {
      ...{ pupilId: nina.id, type: 'warning', reason: REASON, heardOn: MONDAY },
      ...values,
    })
  const report = (people: [string, string][], values: object = {}, browser = teacher) =>
    browser.send('POST', '/api/incidents', {
      ...{ kindId: kind.id, happenedOn: MONDAY, minute: 485, facts: 'Une bagarre' },
      people: people.map(([pupilId, part]) => ({ pupilId, part })),
      ...values,
    })
  const lastMeasure = () => Measure.query().orderBy('createdAt', 'desc').firstOrFail()
  const act = async (
    path: string,
    values: object = {},
    browser: TestBrowser = school,
    method: 'POST' | 'PUT' = 'POST'
  ) => {
    const { id, version } = await lastMeasure()
    return codeOf(browser, method, `/api/measures/${id}${path}`, { version, ...values })
  }
  const pronounce = (values: object = {}, browser: TestBrowser = manager) =>
    act('/pronouncement', { decidedBy: 'head', publication: 'now', ...values }, browser)
  const seenBy = (browser: TestBrowser) =>
    pick(dataOf(browser, 'GET', FAMILY_RECORD), ({ children }) =>
      children.find((one: any) => one.pupil.id === nina.id)
    )
  const measuresSeenBy = (browser: TestBrowser) => pick(seenBy(browser), (one) => one.measures)
  const lastEntry = () => NotebookEntry.query().orderBy('createdAt', 'desc').firstOrFail()
  return {
    ...{ ...day, kind, watcher, pupil, manager, schoolLife: school },
    ...{ punish, prepare, report, lastMeasure, act, pronounce, seenBy, measuresSeenBy, lastEntry },
  }
}
