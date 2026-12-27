import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Lesson from '#models/lesson'
import { checkPublication, publish } from '#services/publication'
import TimetableManager from '#services/timetable_manager'
import { loadBoard } from '#services/week_board/load'
import type WeekBoard from '#services/week_board/board'

const LETTERS = { 1: 'a', 2: 'b', 3: null } as const

/**
 * Gives each lesson its first free place and a room, the longest ones first. A
 * few of them stay without a place, as in a real school.
 */
function fill(board: WeekBoard) {
  const lessons = [...board.lessons.values()].sort((a, b) => b.slotCount - a.slotCount)
  return lessons.flatMap((lesson) => {
    const places = board.placesOf(lesson.id)
    const spot =
      places.find(({ state }) => state === 'free') ??
      places.find(({ state }) => state === 'discouraged')
    if (!spot) return []
    lesson.placement = spot.place
    lesson.roomIds = board.freeRooms(lesson.id, spot.place).slice(0, 1)
    return [lesson]
  })
}

/**
 * Fills and publishes the first timetable of the fictional school, then leaves a
 * copy of it as a draft.
 */
export async function publishDemoTimetable(
  timetableId: string,
  authorId: string,
  trx: TransactionClientContract
) {
  const { board, timetable } = await loadBoard(timetableId, trx)
  for (const { id, placement, canChooseWeek, roomIds } of fill(board)) {
    const { weekday, startMinute, endMinute, weeks } = placement!
    const placedWeek = canChooseWeek ? LETTERS[weeks] : null
    const lesson = await Lesson.findOrFail(id, { client: trx })
    await lesson.merge({ weekday, startMinute, endMinute, placedWeek }).save()
    await lesson.related('rooms').attach(roomIds, trx)
  }
  const { digest } = await checkPublication(timetableId, trx)
  await publish(timetableId, { digest, authorId, isUrgent: true }, trx)
  const copy = { name: 'Brouillon de janvier', fromId: timetableId }
  await new TimetableManager(trx).create(timetable.schoolYearId, copy)
}
