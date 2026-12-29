import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import DaySlot from '#models/day_slot'
import Enrolment from '#models/enrolment'
import LunchRule from '#models/lunch_rule'
import SchoolYear from '#models/school_year'
import { readAttendanceSettings } from '#services/attendance/settings'
import { activeOn } from '#services/calendar'
import { joinSteps } from '#services/lesson_hours'
import { readLeaveRules } from '#services/study/leave_rules'
import { findPupilsOut, readPupilDays } from '#services/study/pupil_days'
import { isExpectedInStudy, type Hours } from '#services/study/stay'

/**
 * One day of the school, to tell who has to be in a study period
 */
export default class StudyDay {
  private constructor(
    readonly day: string,

    /**
     * The hours of the school on this day
     */
    readonly slots: Hours[],

    /**
     * Those who are in a class on this day
     */
    readonly pupilIds: Set<string>,
    private readonly isKept: (pupilId: string, period: Hours) => boolean,
    private readonly client: QueryClientContract
  ) {}

  static async read(day: string, client: QueryClientContract): Promise<StudyDay> {
    const year = await SchoolYear.query({ client })
      .where('startsOn', '<=', day)
      .where('endsOn', '>=', day)
      .first()
    const steps = year
      ? await DaySlot.query({ client })
          .where({ schoolYearId: year.id, weekday: DateTime.fromISO(day).weekday })
          .orderBy('startMinute')
      : []
    const lunch = year ? await LunchRule.findBy({ schoolYearId: year.id }, { client }) : null
    const links = await activeOn(Enrolment.query({ client }).where('kind', 'class'), day)
    const ids = [...new Set(links.map(({ pupilId }) => pupilId))]
    const ruleOf = await readLeaveRules(ids, day, client)
    const dayOf = await readPupilDays(ids, day, client)
    const { halfDayCut } = await readAttendanceSettings(client)
    return new StudyDay(
      day,
      joinSteps(steps).map(({ startMinute, endMinute }) => ({ startMinute, endMinute })),
      new Set(ids),
      (id, period) => isExpectedInStudy(ruleOf(id), dayOf(id), period, { halfDayCut, lunch }),
      client
    )
  }

  holds({ startMinute, endMinute }: Hours) {
    return this.slots.some(
      (slot) => slot.startMinute === startMinute && slot.endMinute === endMinute
    )
  }

  /**
   * Those who have to stay without a lesson, but for a class that is out
   */
  async listExpected(period: Hours): Promise<string[]> {
    const ids = [...this.pupilIds].filter((id) => this.isKept(id, period))
    const out = await findPupilsOut(ids, this.day, period, this.client)
    return ids.filter((id) => !out.has(id))
  }
}
