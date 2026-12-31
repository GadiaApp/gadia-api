import { DateTime } from 'luxon'
import type { HttpContext } from '@adonisjs/core/http'
import type { Grant } from '#contracts/rights'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import { InvalidPeriod } from '#exceptions/structure_exceptions'
import { today } from '#services/calendar'
import { readShownDetentions, type ShownDetention } from '#services/pupil_record/family_record'
import {
  listChanges,
  listOwnSchedules,
  listScheduleOwners,
  ownerOf,
  readSchedule,
  type Days,
  type ScheduleOwner,
} from '#services/schedules'
import { readTypicalWeek } from '#services/typical_week'
import { idValidator } from '#validators/id'
import { choicesValidator, scheduleValidator, schoolScheduleValidator } from '#validators/schedules'

function read(owner: ScheduleOwner, days: Days) {
  if (days.to < days.from) throw new InvalidPeriod()
  return readSchedule(owner, days)
}

const isOfFamily = ({ scope }: Grant) => scope.kind === 'self' || scope.kind === 'children'

type PupilOwner = Extract<ScheduleOwner, { kind: 'pupil' }>

const DAYS_OF_CHANGES = 7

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
   * What changes in the next days, for the person and for each of their children
   */
  async changes({ signedIn }: HttpContext) {
    const { rights } = signedIn
    const from = rights.day
    const days = { from, to: DateTime.fromISO(from).plus({ days: DAYS_OF_CHANGES }).toISODate()! }
    const schedules = await listOwnSchedules(rights)
    const found = []
    for (const own of schedules) {
      found.push({ ...own, lessons: await listChanges(ownerOf(own), days) })
    }
    return { ...days, schedules: found }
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
    const owner = await this.openPupil(ctx, params.id)
    const schedule = await read(owner, days)
    return { ...schedule, detentions: await this.detentionsOf(ctx, owner, days) }
  }

  /**
   * Only for a family that also follows the notebook of the pupil
   */
  private async detentionsOf(
    ctx: HttpContext,
    owner: PupilOwner,
    days: Days
  ): Promise<ShownDetention[]> {
    const follows = owner.isFamily && (await ctx.signedIn.rights.explain('record.follow', owner.id))
    return follows ? readShownDetentions(owner.id, days) : []
  }

  async typicalGroup({ request }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    return readTypicalWeek({ kind: 'group', id: params.id }, today())
  }

  async typicalTeacher({ request }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    return readTypicalWeek({ kind: 'teacher', id: params.id }, today())
  }

  async typicalRoom({ request }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    return readTypicalWeek({ kind: 'room', id: params.id }, today())
  }

  async typicalPupil(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return readTypicalWeek(await this.openPupil(ctx, params.id), today())
  }

  /**
   * Checks who asks for the timetable of a pupil, and what they can know of the classes.
   */
  private async openPupil(ctx: HttpContext, id: string) {
    const grant = await ctx.signedIn.rights.explain('pupil.timetable', id)
    ctx.accessed({ kind: 'pupil', id }, grant ? [grant] : [])
    if (!grant) throw new PupilNotFound()
    const groupsOn = (await this.seesEveryClass(ctx, grant)) ? null : ctx.signedIn.rights.day
    return { kind: 'pupil' as const, id, groupsOn, isFamily: isOfFamily(grant) }
  }

  /**
   * The family, and those who follow the whole school. The others only know the
   * classes of today, as on the page of the pupil.
   */
  private async seesEveryClass({ signedIn, params }: HttpContext, grant: Grant) {
    if (isOfFamily(grant)) return true
    const record = await signedIn.rights.explain('pupil.record', params.id)
    return record?.scope.kind === 'school'
  }
}
