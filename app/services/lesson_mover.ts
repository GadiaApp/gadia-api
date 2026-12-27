import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ChangedMeanwhile, ReferenceNotFound } from '#exceptions/structure_exceptions'
import { InvalidPlace, LessonLocked } from '#exceptions/timetable_exceptions'
import Lesson from '#models/lesson'
import type { WeekLetter } from '#models/week_kind'
import { dropAgreements } from '#services/conflict_agreements'
import { NO_PLACE } from '#services/lesson_place'
import { lockDraft } from '#services/timetable_manager'
import { type Moves } from '#services/week_board/board'
import { loadBoard } from '#services/week_board/load'

export interface LessonMove {
  id: string
  version: number

  /**
   * Null takes the lesson off the grid
   */
  place: { weekday: number; startMinute: number; week?: WeekLetter } | null

  /**
   * Left out, the rooms stay the same
   */
  roomIds?: string[]
}

const BIT_OF = { a: 1, b: 2 } as const

/**
 * Moves lessons of a draft, all of them or none. Placing, exchanging, putting
 * aside and undoing are all lists of moves. A lesson that would be in conflict
 * is moved all the same: the answer says what is wrong.
 */
export async function moveLessons(
  timetableId: string,
  moves: LessonMove[],
  trx: TransactionClientContract
) {
  await lockDraft(timetableId, trx)
  const lessons = await Lesson.query({ client: trx })
    .where({ timetableId })
    .whereIn(
      'id',
      moves.map(({ id }) => id)
    )
    .forUpdate()
  if (lessons.length < moves.length) throw new ReferenceNotFound()
  const rows = new Map(lessons.map((lesson) => [lesson.id, lesson]))
  const { board } = await loadBoard(timetableId, trx)

  const places: Moves = new Map()
  for (const { id, version, place } of moves) {
    const lesson = rows.get(id)!
    if (lesson.version !== version) throw new ChangedMeanwhile()
    if (lesson.isLocked) throw new LessonLocked()
    if (!place) {
      places.set(id, null)
      continue
    }
    const { weekday, startMinute, week } = place
    if ((lesson.weeks === 'either') !== (week !== undefined)) throw new InvalidPlace()
    const endMinute = board.grid.endOf(weekday, startMinute, lesson.slotCount)
    if (endMinute === null) throw new InvalidPlace()
    const weeks = week ? BIT_OF[week] : board.lessons.get(id)!.weeks
    places.set(id, { weekday, startMinute, endMinute, weeks })
  }
  if (places.keys().some((id) => board.blockOf(id).some((member) => !places.has(member))))
    throw new InvalidPlace()

  await dropAgreements([...places.keys()], trx)
  for (const { id, version, place, roomIds } of moves) {
    const lesson = rows.get(id)!
    const placed = places.get(id)
    const values = placed
      ? {
          weekday: placed.weekday,
          startMinute: placed.startMinute,
          endMinute: placed.endMinute,
          placedWeek: place!.week ?? null,
        }
      : NO_PLACE
    await lesson.merge({ ...values, version: version + 1 }).save()
    if (roomIds) await lesson.related('rooms').sync(roomIds, true, trx)
  }
  const { board: after } = await loadBoard(timetableId, trx)
  return {
    lessons: moves.map(({ id, version }) => ({ id, version: version + 1 })),
    issues: after.issuesOf(moves.map(({ id }) => id)),
  }
}
