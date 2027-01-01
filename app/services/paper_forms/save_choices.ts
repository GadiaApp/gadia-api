import { isDeepStrictEqual } from 'node:util'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { ChoicesDiffer } from '#exceptions/form_exceptions'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Form from '#models/form'
import FormSheet from '#models/form_sheet'
import FamilyService from '#services/family_service'
import { groupBy } from '#services/group_by'
import { readKnownChoices } from '#services/paper_forms/forms'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { lockRow } from '#services/structure_change'
import { writeChoices } from '#services/year_plan/choices'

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
  const news = answered.filter(({ pupilId, answer }) => {
    const choice = { levelId, subjectIds: answer!.toSorted() }
    return !isDeepStrictEqual(before.get(pupilId), choice)
  })
  const settled = new Set([...replacedIds, ...keptIds])
  if (news.some(({ pupilId }) => before.has(pupilId) && !settled.has(pupilId)))
    throw new ChoicesDiffer()
  const kept = new Set(keptIds)
  const written = news.filter(({ pupilId }) => !(before.has(pupilId) && kept.has(pupilId)))
  const sameOf = groupBy(written, ({ answer }) => answer!.join())
  for (const key of new Set(written.map(({ answer }) => answer!.join()))) {
    const same = sameOf(key)
    const pupilIds = same.map(({ pupilId }) => pupilId)
    const input = { pupilIds, levelId, subjectIds: same[0].answer! }
    await writeChoices(known.schoolYearId, input, rights, trx, log)
  }
  return { savedCount: written.length }
}
