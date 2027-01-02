import { isDeepStrictEqual } from 'node:util'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { ChoicesDiffer } from '#exceptions/form_exceptions'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Form from '#models/form'
import FormSheet from '#models/form_sheet'
import Training from '#models/training'
import FamilyService from '#services/family_service'
import { groupBy } from '#services/group_by'
import { readKnownChoices } from '#services/paper_forms/forms'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { lockRow } from '#services/structure_change'
import { writeChoices } from '#services/year_plan/choices'
import { writePupilTrainings } from '#services/year_plan/planned_trainings'

interface Settled {
  /**
   * Pupils whose former choice gives way to the paper
   */
  replacedIds: string[]

  /**
   * Pupils whose former choice stays
   */
  keptIds: string[]
}

/**
 * Writes the answers of the paper as the choices of the pupils. A choice that was already there, and
 * is another one, never goes away by itself: somebody has to say which one stays. A pupil who chose
 * nothing keeps what they had, and so does the family of the person, for somebody else to do.
 */
export async function saveChoices(
  id: string,
  { replacedIds, keptIds }: Settled,
  rights: Rights,
  trx: TransactionClientContract,
  log: (target: Target, grants: Grant[]) => Promise<void>
) {
  const known = await Form.find(id, { client: trx })
  if (!known) throw new StructureNotFound()
  await lockOpenYear(known.schoolYearId, trx)
  const { levelId } = await lockRow(Form, id, trx)
  const sheets = await FormSheet.query({ client: trx })
    .where('formId', id)
    .whereNull('review')
    .whereNotNull('answer')
    .where(rights.pupils('form.manage', 'pupil_id'))
    .forUpdate()
  const family = await new FamilyService(trx).relativesOf(rights.personId)
  const answered = sheets.filter(
    ({ pupilId, answer }) =>
      answer!.length > 0 && pupilId !== rights.personId && !family.has(pupilId)
  )
  const before = await readKnownChoices(
    known,
    answered.map(({ pupilId }) => pupilId),
    trx
  )
  const trainings = await Training.query({ client: trx }).where({ levelId })
  const series = trainings.filter((one) => !one.hasElectives)
  const seriesIds = new Set(series.map((one) => one.id))
  const seriesOf = (answer: string[]) => answer.find((one) => seriesIds.has(one)) ?? null
  const news = answered.filter(({ pupilId, answer }) => {
    const seriesId = seriesOf(answer!)
    const choice = { levelId, subjectIds: seriesId ? [] : answer!.toSorted(), seriesId }
    return !isDeepStrictEqual(before.get(pupilId), choice)
  })
  const settled = new Set([...replacedIds, ...keptIds])
  if (news.some(({ pupilId }) => before.has(pupilId) && !settled.has(pupilId)))
    throw new ChoicesDiffer()
  const kept = new Set(keptIds)
  const written = news.filter(({ pupilId }) => !(before.has(pupilId) && kept.has(pupilId)))
  const general = trainings.filter((one) => one.hasElectives)
  const leaving = written.filter(
    ({ pupilId, answer }) => before.get(pupilId)?.seriesId && !seriesOf(answer!)
  )
  if (leaving.length > 0) {
    const pupilIds = leaving.map(({ pupilId }) => pupilId)
    const trainingId = general.length === 1 ? general[0].id : null
    await writePupilTrainings(known.schoolYearId, { pupilIds, trainingId }, rights, trx, log)
  }
  const sameOf = groupBy(written, ({ answer }) => answer!.join())
  for (const key of new Set(written.map(({ answer }) => answer!.join()))) {
    const same = sameOf(key)
    const pupilIds = same.map(({ pupilId }) => pupilId)
    const trainingId = seriesOf(same[0].answer!)
    const input = { pupilIds, levelId, subjectIds: same[0].answer! }
    if (trainingId)
      await writePupilTrainings(known.schoolYearId, { pupilIds, trainingId }, rights, trx, log)
    else await writeChoices(known.schoolYearId, input, rights, trx, log)
  }
  return { savedCount: written.length }
}
