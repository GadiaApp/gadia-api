import { randomUUID } from 'node:crypto'
import PupilChoice from '#models/pupil_choice'
import PupilOption from '#models/pupil_option'
import { bulkInsert } from '#services/bulk_insert'
import { findChange, type WriteContext } from '#services/import/write_context'

/**
 * Writes what the pupils chose for the year, in place of what the preview says it replaces.
 */
export async function writeChoices(context: WriteContext) {
  const { trx, year } = context
  const items = [...context.pick('choice', 'add'), ...context.pick('choice', 'change')]
  const own = (field: string) =>
    items
      .filter(({ values }) => findChange(values, field))
      .map(({ ref, values }) => ({
        ...{ id: randomUUID(), pupilId: context.idOf(ref) },
        ...{ levelId: values.levelRef!, values },
      }))

  const chosen = own('subjects')
  const schoolYearId = year.id
  await PupilChoice.query({ client: trx })
    .where({ schoolYearId })
    .whereIn(
      'pupilId',
      chosen.map(({ pupilId }) => pupilId)
    )
    .delete()
  const choices = chosen.map(({ id, pupilId, levelId }) => ({ id, pupilId, levelId, schoolYearId }))
  await bulkInsert(PupilChoice, choices, trx)
  const subjects = chosen.flatMap(({ id, values }) =>
    (values.subjects ?? []).map(({ ref }) => ({ pupil_choice_id: id, subject_id: ref }))
  )
  if (subjects.length > 0) await trx.table('pupil_choice_subjects').multiInsert(subjects)

  const followed = own('options')
  await PupilOption.query({ client: trx })
    .where({ schoolYearId })
    .whereIn(
      'pupilId',
      followed.map(({ pupilId }) => pupilId)
    )
    .delete()
  await bulkInsert(
    PupilOption,
    followed.map(({ id, pupilId }) => ({ id, pupilId, schoolYearId })),
    trx
  )
  const options = followed.flatMap(({ id, values }) =>
    (values.options ?? []).map(({ ref }) => ({ pupil_option_id: id, subject_id: ref }))
  )
  if (options.length > 0) await trx.table('pupil_option_subjects').multiInsert(options)
}
