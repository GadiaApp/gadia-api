import type { ApiClient } from '@japa/api-client'
import Absence from '#models/absence'
import AbsenceReason from '#models/absence_reason'
import Guardianship from '#models/guardianship'
import type { TestBrowser } from '#tests/helpers/browser'
import { MONDAY } from '#tests/helpers/days'
import { addGuardian } from '#tests/helpers/family'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { entry, finish, openRollCall, sending } from '#tests/helpers/roll_calls'
import { signInAs } from '#tests/helpers/signed_in'

export const SECRET = 'Rendez-vous chez le cardiologue'
const REASON = { isValid: true, isCounted: false, isHealth: false, isShownToFamily: true }
const FAMILY = '/api/family/attendance'

/**
 * Nina is away from maths. Her parents live apart, and an aunt only follows.
 */
export async function openFamily(client: ApiClient) {
  const day = await openRollCall(client)
  await AbsenceReason.query().delete()
  const nina = day.pupilOfMartin
  const [anna, bruno, carla] = [
    await createPerson('Anna', 'Roux'),
    await createPerson('Bruno', 'Petit'),
    await createPerson('Carla', 'Roux'),
  ]
  await Guardianship.query().where('pupilId', nina.id).delete()
  await addGuardian(anna, nina)
  await addGuardian(bruno, nina)
  await addGuardian(carla, nina, 'follow')
  const reason = await AbsenceReason.create({ name: 'Maladie', ...REASON, position: 0 })
  const hidden = await AbsenceReason.create({
    ...{ ...REASON, name: 'Interne', isShownToFamily: false },
    position: 1,
  })
  await finish(day.teacher, day.maths.id, sending([entry(nina.id, 'absent'), entry(day.lea.id)]))
  const absence = await Absence.findByOrFail('pupilId', nina.id)
  const mother = await signInAs(client, anna.id)
  const father = await signInAs(client, bruno.id)
  const aunt = await signInAs(client, carla.id)
  const { startMinute, endMinute } = absence
  const period = { startsOn: MONDAY, startMinute, endsOn: MONDAY, endMinute }
  const say = (browser: TestBrowser, values: object = {}, pupilId = nina.id) =>
    codeOf(browser, 'POST', `/api/family/pupils/${pupilId}/statements`, {
      ...period,
      reasonId: reason.id,
      text: SECRET,
      ...values,
    })
  const childOf = (browser: TestBrowser) =>
    pick(dataOf(browser, 'GET', FAMILY), ({ children }) =>
      children.find((one: any) => one.pupil.id === nina.id)
    )
  const stateOf = (browser: TestBrowser) => pick(childOf(browser), (one) => one.absences[0])
  const ownOf = (browser: TestBrowser) => pick(childOf(browser), (one) => one.statements[0])
  const decide = async (values: object) => {
    const { version } = await absence.refresh()
    const body = { absences: [{ id: absence.id, version }], ...values }
    return codeOf(day.school.browser, 'POST', '/api/absences/decisions', body)
  }
  return {
    ...{ ...day, nina, anna, bruno, mother, father, aunt, reason, hidden, absence, period },
    ...{ say, childOf, stateOf, ownOf, decide },
  }
}
