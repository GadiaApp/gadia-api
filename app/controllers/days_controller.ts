import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import {
  checkExtra,
  listDayLessons,
  listDayPlaces,
  listFreeRooms,
  listNeighbours,
  listStaff,
  listSubstitutes,
  readDay,
  readLesson,
} from '#services/day_changes/day_directory'
import {
  dayValidator,
  extraCheckValidator,
  freeRoomsValidator,
  placesValidator,
} from '#validators/days'
import { idValidator } from '#validators/id'

/**
 * What happens on a day, and what is free for each lesson
 */
export default class DaysController {
  async show(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(dayValidator)
    const { rights } = ctx.signedIn
    ctx.accessed({ kind: 'absence', id: null }, rights.of('timetable.change'))
    return readDay(params.day, rights, db.connection())
  }

  /**
   * Every lesson of the day, to choose several of them
   */
  async lessons({ request, signedIn, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(dayValidator)
    showsNobody()
    return { lessons: await listDayLessons(params.day, signedIn.rights, db.connection()) }
  }

  async neighbours({ request, signedIn, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    return { lessons: await listNeighbours(params.id, signedIn.rights, db.connection()) }
  }

  /**
   * What an extra lesson would meet. Nothing is written.
   */
  async checkExtra({ request, signedIn, showsNobody }: HttpContext) {
    const moment = await request.validateUsing(extraCheckValidator)
    showsNobody()
    return checkExtra(moment, signedIn.rights, db.connection())
  }

  async lesson({ request, signedIn, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    return readLesson(params.id, signedIn.rights, db.connection())
  }

  async staff({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(dayValidator)
    showsNobody()
    return { people: await listStaff(params.day, db.connection()) }
  }

  async substitutes({ request, signedIn, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    return { teachers: await listSubstitutes(params.id, signedIn.rights, db.connection()) }
  }

  async places({ request, signedIn, showsNobody }: HttpContext) {
    const { params, from, to } = await request.validateUsing(placesValidator)
    showsNobody()
    return listDayPlaces(params.id, { from, to }, signedIn.rights, db.connection())
  }

  async rooms({ request, signedIn, showsNobody }: HttpContext) {
    const { params, day, startMinute } = await request.validateUsing(freeRoomsValidator)
    showsNobody()
    const place = day && startMinute !== undefined ? { day, startMinute } : null
    return { rooms: await listFreeRooms(params.id, place, signedIn.rights, db.connection()) }
  }
}
