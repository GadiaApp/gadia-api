import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import { PartRefused, ReferenceNotFound } from '#exceptions/structure_exceptions'
import Subject from '#models/subject'
import { lockRow } from '#services/structure_change'

/**
 * Says which subjects a subject is taught as. It can be one of them, next to others. The former
 * parts that are not named again become ordinary subjects.
 */
export async function setParts(id: string, partIds: string[], trx: TransactionClientContract) {
  const whole = await lockRow(Subject, id, trx)
  const parts = await Subject.query({ client: trx })
    .whereIn('id', partIds)
    .orderBy('id')
    .forUpdate()
  if (parts.length < partIds.length) throw new ReferenceNotFound()
  const wholes = await Subject.query({ client: trx }).whereIn('wholeId', partIds).select('wholeId')
  const hasParts = new Set(wholes.map(({ wholeId }) => wholeId))
  const isFree = (part: Subject) =>
    part.id === id ||
    (!part.isElective && !hasParts.has(part.id) && [null, id].includes(part.wholeId))
  const isPart = whole.wholeId !== null && whole.wholeId !== id
  if (isPart || !parts.every(isFree)) throw new PartRefused()
  await Subject.query({ client: trx }).where({ wholeId: id }).update({ wholeId: null })
  await Subject.query({ client: trx }).whereIn('id', partIds).update({ wholeId: id })
  return { id }
}

/**
 * The subjects that a group has a course for when it follows a subject: its parts, or itself
 */
export async function readTaught(subjectId: string, client: QueryClientContract) {
  const parts = await Subject.query({ client })
    .where({ wholeId: subjectId, isActive: true })
    .orderBy('name')
  return parts.length > 0 ? parts.map(({ id }) => id) : [subjectId]
}
