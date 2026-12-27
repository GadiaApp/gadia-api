import type { HttpContext } from '@adonisjs/core/http'
import type { Grant } from '#contracts/rights'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import { InvalidPeriod } from '#exceptions/structure_exceptions'
import { today } from '#services/calendar'
import {
  listOwnSchedules,
  listScheduleOwners,
  readSchedule,
  type Days,
  type ScheduleOwner,
} from '#services/schedules'
import { choicesValidator, scheduleValidator, schoolScheduleValidator } from '#validators/schedules'

function read(owner: ScheduleOwner, days: Days) {
  if (days.to < days.from) throw new InvalidPeriod()
  return readSchedule(owner, days)
}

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
    return read({ kind: 'school' }, { from, to })
  }

  async group({ request }: HttpContext) {
    const { params, ...days } = await request.validateUsing(scheduleValidator)
    return read({ kind: 'group', id: params.id }, days)
  }

  async teacher({ request }: HttpContext) {
    const { params, ...days } = await request.validateUsing(scheduleValidator)
    return read({ kind: 'teacher', id: params.id }, days)
  }

  async room({ request }: HttpContext) {
    const { params, ...days } = await request.validateUsing(scheduleValidator)
    return read({ kind: 'room', id: params.id }, days)
  }

  async pupil(ctx: HttpContext) {
    const { params, ...days } = await ctx.request.validateUsing(scheduleValidator)
    const grant = await ctx.signedIn.rights.explain('pupil.timetable', params.id)
    ctx.accessed({ kind: 'pupil', id: params.id }, grant ? [grant] : [])
    if (!grant) throw new PupilNotFound()
    const groupsOn = (await this.seesEveryClass(ctx, grant)) ? null : ctx.signedIn.rights.day
    return read({ kind: 'pupil', id: params.id, groupsOn }, days)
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
}
