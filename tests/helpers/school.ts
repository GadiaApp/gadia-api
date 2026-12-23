import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Teaching from '#models/teaching'
import EnrolmentService from '#services/enrolment_service'
import GuardianshipService from '#services/guardianship_service'
import Group from '#models/group'
import { createPerson, createStructure } from '#tests/helpers/people'

const START = '2026-09-01'
const END = '2027-08-31'

/**
 * Creates only the people of the reference cases of the rights. Mrs Martin
 * teaches in 2de B, where her daughter Léa is. Her son Paul is in 1re A, with
 * a pupil she does not know. A substitute takes 2de B from 3 to 21 March.
 */
export async function createReferenceSchool(outer?: TransactionClientContract) {
  return (outer ?? db).transaction(async (trx: TransactionClientContract) => {
    const { year, classB } = await createStructure(trx)
    const classOfPaul = await Group.create(
      { schoolYearId: year.id, kind: 'class', name: '1re A' },
      { client: trx }
    )
    const martin = await createPerson('Claire', 'Martin', trx)
    const substitute = await createPerson('Hugo', 'Petit', trx)
    const paul = await createPerson('Paul', 'Martin', trx)
    const lea = await createPerson('Léa', 'Martin', trx)
    const pupilOfMartin = await createPerson('Nina', 'Roussel', trx)
    const classmateOfPaul = await createPerson('Oscar', 'Vidal', trx)

    const teaching = { groupId: classB.id, subject: 'Mathématiques' }
    await Teaching.create(
      { ...teaching, teacherId: martin.id, startsOn: START, endsOn: END },
      { client: trx }
    )
    await Teaching.create(
      { ...teaching, teacherId: substitute.id, startsOn: '2027-03-03', endsOn: '2027-03-21' },
      { client: trx }
    )

    const enrolments = new EnrolmentService()
    for (const { id: pupilId } of [paul, classmateOfPaul]) {
      await enrolments.enrol({ pupilId, groupId: classOfPaul.id, from: START }, trx)
    }
    for (const { id: pupilId } of [lea, pupilOfMartin]) {
      await enrolments.enrol({ pupilId, groupId: classB.id, from: START }, trx)
    }
    const guardians = new GuardianshipService()
    for (const { id: pupilId } of [paul, lea]) {
      await guardians.setAccess(
        { pupilId, guardianId: martin.id, access: 'full', from: START },
        trx
      )
    }
    return { classB, classOfPaul, martin, substitute, paul, lea, pupilOfMartin, classmateOfPaul }
  })
}
