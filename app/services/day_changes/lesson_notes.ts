import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { LessonBegun, LessonCancelled, LessonNotFound } from '#exceptions/day_exceptions'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import Occurrence from '#models/occurrence'
import { schoolTime } from '#services/calendar'
import { canCorrectPast, grantsOver, usedGrants } from '#services/day_changes/reach'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { lockRow } from '#services/structure_change'

/**
 * Those who can write a word on a lesson: whoever changes it, and its own teachers
 */
function writersOf(lesson: Occurrence, rights: Rights): Grant[] {
  const isGiven = ({ personId }: Grant) => lesson.teachers.some(({ id }) => id === personId)
  return [...grantsOver(rights, lesson.groups), ...rights.of('lesson.note').filter(isGiven)]
}

/**
 * Reads what a teacher needs to write a word on their own lesson.
 */
export async function readNote(id: string, rights: Rights) {
  const lesson = await Occurrence.query()
    .where({ id })
    .preload('teachers')
    .preload('groups')
    .first()
  if (!lesson || writersOf(lesson, rights).length === 0) throw new LessonNotFound()
  return { version: lesson.version, note: lesson.note }
}

/**
 * Writes, or removes, the word that the pupils read on a lesson. It shows at once: it changes
 * neither when nor where they come, and sends no alert.
 */
export async function writeNote(
  { id, version, note }: { id: string; version: number; note: string | null },
  rights: Rights,
  trx: TransactionClientContract
) {
  const seen = await Occurrence.find(id, { client: trx })
  if (!seen) throw new LessonNotFound()
  await lockOpenYear(seen.schoolYearId, trx)
  const lesson = await lockRow(Occurrence, id, trx)
  await lesson.load((loader) => loader.load('teachers').load('groups'))
  const grants = writersOf(lesson, rights)
  if (grants.length === 0) throw new LessonNotFound()
  if (lesson.version !== version) throw new ChangedMeanwhile()
  if (lesson.isCancelled) throw new LessonCancelled()
  const { day, minute } = schoolTime()
  const isOver = lesson.heldOn < day || (lesson.heldOn === day && lesson.endMinute <= minute)
  if (isOver && !canCorrectPast(grants)) throw new LessonBegun()
  await lesson.merge({ note, version: version + 1 }).save()
  return usedGrants(grants)
}
