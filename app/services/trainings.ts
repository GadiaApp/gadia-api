import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import Level from '#models/level'
import Training from '#models/training'
import TrainingOffer from '#models/training_offer'
import { TrainingWithoutElectives } from '#exceptions/year_plan_exceptions'
import { lockRow } from '#services/structure_change'

interface TrainingValues {
  name: string
  shortName: string | null
  hasElectives: boolean
  nextId: string | null
}

/**
 * Changes of the trainings of a level wait for each other: one of them, and only one, is for the
 * pupils of whom nothing is known.
 */
const lockLevel = (id: string, trx: TransactionClientContract) => lockRow(Level, id, trx)

async function checkNext(
  nextId: string | null | undefined,
  levelId: string,
  trx: TransactionClientContract
) {
  if (!nextId) return
  const next = await Training.find(nextId, { client: trx })
  if (!next || next.levelId === levelId) throw new ReferenceNotFound()
}

const makeDefault = async (training: Training, trx: TransactionClientContract) => {
  await Training.query({ client: trx })
    .where({ levelId: training.levelId, isDefault: true })
    .update({ isDefault: false })
  await training.merge({ isDefault: true }).save()
}

/**
 * The first training of a level is the default one, until one with electives comes: without any
 * answer, a pupil goes to the general training and not to a technological one.
 */
export async function addTraining(
  levelId: string,
  values: TrainingValues,
  trx: TransactionClientContract
) {
  await lockLevel(levelId, trx)
  await checkNext(values.nextId, levelId, trx)
  const usual = await Training.query({ client: trx }).where({ levelId, isDefault: true }).first()
  const isBetter = values.hasElectives && usual?.hasElectives === false
  const training = await Training.create({ ...values, levelId, isDefault: !usual }, { client: trx })
  if (isBetter) await makeDefault(training, trx)
  return training
}

export async function changeTraining(
  id: string,
  { isDefault, ...values }: Partial<TrainingValues> & { isDefault?: true },
  trx: TransactionClientContract
) {
  const training = await lockRow(Training, id, trx)
  await lockLevel(training.levelId, trx)
  await checkNext(values.nextId, training.levelId, trx)
  await training.merge(values).save()
  if (isDefault) await makeDefault(training, trx)
}

/**
 * The database refuses while a class or a pupil has it. Another one takes its place as the default.
 */
export async function removeTraining(id: string, trx: TransactionClientContract) {
  const training = await lockRow(Training, id, trx)
  const { levelId, isDefault } = training
  await lockLevel(levelId, trx)
  await training.delete()
  if (!isDefault) return
  const other = await Training.query({ client: trx }).where({ levelId }).orderBy('name').first()
  if (other) await makeDefault(other, trx)
}

type OfferKind = 'elective' | 'option'

/**
 * What the pupils of each training can choose. Without any, they choose among all that the school
 * has.
 */
export async function readOffers() {
  const offers = await TrainingOffer.query().orderBy('subjectId')
  const found = Map.groupBy(offers, ({ trainingId, kind }) => `${trainingId} ${kind}`)
  return (trainingId: string, kind: OfferKind) =>
    (found.get(`${trainingId} ${kind}`) ?? []).map(({ subjectId }) => subjectId)
}

/**
 * Replaces what a training offers. A subject that is in both lists is an elective.
 */
export async function setOffers(
  id: string,
  { electiveIds, optionIds }: { electiveIds: string[]; optionIds: string[] },
  trx: TransactionClientContract
) {
  const training = await lockRow(Training, id, trx)
  if (!training.hasElectives && electiveIds.length > 0) throw new TrainingWithoutElectives()
  const electives = new Set(electiveIds)
  const rows = [
    ...electiveIds.map((subjectId) => ({ subjectId, kind: 'elective' })),
    ...optionIds
      .filter((one) => !electives.has(one))
      .map((subjectId) => ({ subjectId, kind: 'option' })),
  ]
  await TrainingOffer.query({ client: trx }).where({ trainingId: id }).delete()
  const links = rows.map(({ subjectId, kind }) => ({
    training_id: id,
    subject_id: subjectId,
    kind,
  }))
  if (links.length > 0) await trx.table('training_offers').multiInsert(links)
}
