import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { RightMissing, PupilNotFound } from '#exceptions/rights_exceptions'
import { readDayBoard } from '#services/attendance/day_board'
import { readClasses, readHistory } from '#services/attendance/history'
import { readAttendanceSettings } from '#services/attendance/settings'
import { schoolTime } from '#services/calendar'
import { lockSchoolSettings } from '#services/school_identity'
import { changeStructure } from '#services/structure_change'
import { attendanceSettingsValidator } from '#validators/absences'
import { dayValidator } from '#validators/days'
import { idValidator } from '#validators/id'

const LIST = { kind: 'list', id: null } as const

/**
 * Who is away, for those who follow a day, a pupil or a class
 */
export default class AttendanceController {
  /**
   * A supervisor only follows the current day
   */
  async day({ request, signedIn, accessed, watched }: HttpContext) {
    const { params } = await request.validateUsing(dayValidator)
    const isFollowing = signedIn.rights
      .of('attendance.day')
      .some(({ role }) => role !== 'supervisor')
    if (!isFollowing && params.day !== schoolTime().day) {
      accessed(LIST, [])
      throw new RightMissing()
    }
    const { content, grants } = await readDayBoard(params.day, signedIn.rights, db.connection())
    watched(LIST, grants)
    return content
  }

  async pupil({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const target = { kind: 'pupil', id: params.id } as const
    accessed(target, [])
    const found = await readHistory(params.id, signedIn.rights, db.connection())
    if (!found) throw new PupilNotFound()
    accessed(target, found.grants)
    return found.content
  }

  async classes({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(dayValidator)
    const { content, grants } = await readClasses(params.day, signedIn.rights, db.connection())
    accessed(LIST, grants)
    return content
  }

  async settings({ showsNobody }: HttpContext) {
    showsNobody()
    return readAttendanceSettings(db.connection())
  }

  async configure(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(attendanceSettingsValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        const settings = await lockSchoolSettings(trx)
        await settings.merge(values).save()
        return { id: null }
      },
      undefined,
      { action: 'attendance.settings', kind: 'setting' }
    )
    return null
  }
}
