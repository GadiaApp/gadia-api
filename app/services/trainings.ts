import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import Level from '#models/level'
import Training from '#models/training'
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
 * The first training of a level is the default one.
 */
export async function addTraining(
  levelId: string,
  values: TrainingValues,
  trx: TransactionClientContract
) {
  await lockLevel(levelId, trx)
  await checkNext(values.nextId, levelId, trx)
  const known = await Training.query({ client: trx }).where({ levelId }).first()
  return Training.create({ ...values, levelId, isDefault: !known }, { client: trx })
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
