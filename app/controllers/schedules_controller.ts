import type { HttpContext } from '@adonisjs/core/http'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import { InvalidPeriod } from '#exceptions/structure_exceptions'
import { today } from '#services/calendar'
import {
  listOwnSchedules,
  listScheduleOwners,
  readSchedule,
  type ScheduleOwner,
} from '#services/schedules'
import { choicesValidator, scheduleValidator, schoolScheduleValidator } from '#validators/schedules'

/**
 * Published timetables, as they really take place
 */
export default class SchedulesController {
  async choices({ request }: HttpContext) {
    const { day = today() } = await request.validateUsing(choicesValidator)
    return listScheduleOwners(day)
  }

  /**
   * Whose timetable the person can call their own
   */
  async mine({ signedIn }: HttpContext) {
    return { schedules: await listOwnSchedules(signedIn.rights) }
  }

  /**
   * Every lesson of the school: a few days at once only
   */
  async school({ request }: HttpContext) {
    const { from, to } = await request.validateUsing(schoolScheduleValidator)
    if (to < from) throw new InvalidPeriod()
    return readSchedule({ kind: 'school' }, { from, to })
  }

  async group(ctx: HttpContext) {
    return this.read(ctx, 'group')
  }

  async teacher(ctx: HttpContext) {
    return this.read(ctx, 'teacher')
  }

  async room(ctx: HttpContext) {
    return this.read(ctx, 'room')
  }

  async pupil(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(scheduleValidator)
    const grant = await ctx.signedIn.rights.explain('pupil.timetable', params.id)
    ctx.accessed({ kind: 'pupil', id: params.id }, grant ? [grant] : [])
    if (!grant) throw new PupilNotFound()
    return this.read(ctx, 'pupil')
  }

  private async read(
    { request }: HttpContext,
    kind: Exclude<ScheduleOwner, { kind: 'school' }>['kind']
  ) {
    const { params, from, to } = await request.validateUsing(scheduleValidator)
    if (to < from) throw new InvalidPeriod()
    return readSchedule({ kind, id: params.id }, { from, to })
  }
}
