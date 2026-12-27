import type { HttpContext } from '@adonisjs/core/http'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import { InvalidPlace } from '#exceptions/timetable_exceptions'
import Lesson from '#models/lesson'
import { createLink, removeLink } from '#services/lesson_links'
import { moveLessons } from '#services/lesson_mover'
import { changeTimetable } from '#services/timetable_change'
import type { Placement } from '#services/week_board/types'
import { loadBoard } from '#services/week_board/load'
import { idValidator } from '#validators/id'
import { linkValidator, movesValidator, placeValidator } from '#validators/timetables'

const LETTERS = { 1: 'a', 2: 'b', 3: null } as const

const BITS = { a: 1, b: 2 } as const

/**
 * "week" is only given for a lesson every other week.
 */
const describePlace = ({ weekday, startMinute, endMinute, weeks }: Placement) => ({
  weekday,
  startMinute,
  endMinute,
  week: LETTERS[weeks],
})

async function openLesson(id: string) {
  const lesson = await Lesson.find(id)
  if (!lesson) throw new StructureNotFound()
  const { board } = await loadBoard(lesson.timetableId)
  return board
}

/**
 * Where the lessons of a timetable can go. Only identifiers leave: a draft names
 * no pupil.
 */
export default class LessonPlacesController {
  async issues({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    const { board } = await loadBoard(params.id)
    return board.check()
  }

  async places({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    const board = await openLesson(params.id)
    const { canChooseWeek } = board.lessons.get(params.id)!
    return board.placesOf(params.id).map(({ place, ...rest }) => {
      const { week, ...hours } = describePlace(place)
      return { ...hours, week: canChooseWeek ? week : null, ...rest }
    })
  }

  async exchanges({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    const board = await openLesson(params.id)
    return board.exchangesOf(params.id)
  }

  /**
   * Rooms of the right type that nobody uses at this time
   */
  async rooms({ request, showsNobody }: HttpContext) {
    const { params, weekday, startMinute, week } = await request.validateUsing(placeValidator)
    showsNobody()
    const board = await openLesson(params.id)
    const { slotCount, weeks } = board.lessons.get(params.id)!
    const endMinute = board.grid.endOf(weekday, startMinute, slotCount)
    if (endMinute === null) throw new InvalidPlace()
    const place = { weekday, startMinute, endMinute, weeks: week ? BITS[week] : weeks }
    return { roomIds: board.freeRooms(params.id, place) }
  }

  /**
   * Lessons that can fill a hole
   */
  async fillers({ request, showsNobody }: HttpContext) {
    const { params, weekday, startMinute, week } = await request.validateUsing(placeValidator)
    showsNobody()
    const { board } = await loadBoard(params.id)
    return board.fillersOf(weekday, startMinute, week && BITS[week])
  }

  async move(ctx: HttpContext) {
    const { params, moves } = await ctx.request.validateUsing(movesValidator)
    const { lessons, issues } = await changeTimetable(
      ctx,
      async (trx) => ({ id: params.id, ...(await moveLessons(params.id, moves, trx)) }),
      params.id
    )
    return { lessons, issues }
  }

  async link(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(linkValidator)
    const { linkId } = await changeTimetable(
      ctx,
      async (trx) => ({ id: params.id, linkId: await createLink(params.id, input, trx) }),
      params.id
    )
    return { id: linkId }
  }

  async unlink(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeTimetable(ctx, async (trx) => ({ id: await removeLink(params.id, trx) }))
    return null
  }
}
