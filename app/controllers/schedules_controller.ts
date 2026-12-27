import type { HttpContext } from '@adonisjs/core/http'
import type { Grant } from '#contracts/rights'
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
    return this.read(ctx, (id) => ({ kind: 'group', id }))
  }

  async teacher(ctx: HttpContext) {
    return this.read(ctx, (id) => ({ kind: 'teacher', id }))
  }

  async room(ctx: HttpContext) {
    return this.read(ctx, (id) => ({ kind: 'room', id }))
  }

  async pupil(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(scheduleValidator)
    const grant = await ctx.signedIn.rights.explain('pupil.timetable', params.id)
    ctx.accessed({ kind: 'pupil', id: params.id }, grant ? [grant] : [])
    if (!grant) throw new PupilNotFound()
    const groupsOn = (await this.seesEveryClass(ctx, grant)) ? null : ctx.signedIn.rights.day
    return this.read(ctx, (id) => ({ kind: 'pupil', id, groupsOn }))
  }

  /**
   * The family, and those who follow the whole school. The others only know the
   * classes of today, as on the page of the pupil.
   */
  private async seesEveryClass({ signedIn, params }: HttpContext, { scope }: Grant) {
    if (scope.kind === 'self' || scope.kind === 'children') return true
    const record = await signedIn.rights.explain('pupil.record', params.id)
    return record?.scope.kind === 'school'
  }

  private async read({ request }: HttpContext, ownerOf: (id: string) => ScheduleOwner) {
    const { params, from, to } = await request.validateUsing(scheduleValidator)
    if (to < from) throw new InvalidPeriod()
    return readSchedule(ownerOf(params.id), { from, to })
  }
}
