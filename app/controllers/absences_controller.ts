import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { Grant } from '#contracts/rights'
import { AbsenceNotFound } from '#exceptions/day_exceptions'
import Occurrence from '#models/occurrence'
import TeacherAbsence from '#models/teacher_absence'
import { GroupAbsences, previewOuting, TeacherAbsences } from '#services/day_changes/absences'
import { openContent } from '#services/import/sealed_content'
import { describeLesson, withDetails } from '#services/schedules'
import { changeStructure } from '#services/structure_change'
import {
  absencePeriodValidator,
  outingEndValidator,
  outingValidator,
  teacherAbsenceValidator,
} from '#validators/days'
import { idValidator } from '#validators/id'

const logged = (id?: string) => ({ action: 'timetable.change', kind: 'absence', id }) as const

/**
 * Notes or ends an outing, with the rights that were really used in the log.
 */
function changeOuting<Result extends { id: string }>(
  ctx: HttpContext,
  id: string | undefined,
  change: (outings: GroupAbsences) => Promise<Result>
) {
  let used: Iterable<Grant> = []
  return changeStructure(
    ctx,
    (trx) => {
      const outings = new GroupAbsences(ctx.signedIn.rights, trx)
      used = outings.grants
      return change(outings)
    },
    undefined,
    { ...logged(id), grants: () => used }
  )
}

/**
 * Teachers who are away, and classes that are out
 */
export default class AbsencesController {
  async declareTeacher(ctx: HttpContext) {
    const { teacherIds, reason, duty, ...period } =
      await ctx.request.validateUsing(teacherAbsenceValidator)
    const { ids, alreadyAway } = await changeStructure(
      ctx,
      async (trx) => {
        const absences = new TeacherAbsences(ctx.signedIn.rights, trx)
        const declared = await absences.declareAll(teacherIds, period, { reason, duty })
        return { id: declared.ids.length === 1 ? declared.ids[0] : null, ...declared }
      },
      undefined,
      logged()
    )
    return { ids, alreadyAway }
  }

  async changeTeacher(ctx: HttpContext) {
    const { params, duty, ...period } = await ctx.request.validateUsing(absencePeriodValidator)
    await changeStructure(
      ctx,
      (trx) => new TeacherAbsences(ctx.signedIn.rights, trx).change(params.id, period, duty),
      undefined,
      logged(params.id)
    )
    return null
  }

  async removeTeacher(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(
      ctx,
      (trx) => new TeacherAbsences(ctx.signedIn.rights, trx).remove(params.id),
      undefined,
      logged(params.id)
    )
    return null
  }

  /**
   * Every reading leaves a line: a reason can tell about somebody's health.
   */
  async reason(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    ctx.accessed({ kind: 'absence', id: params.id }, ctx.signedIn.rights.of('absence.reason'))
    const absence = await TeacherAbsence.find(params.id)
    if (!absence) throw new AbsenceNotFound()
    const { sealedReason } = absence
    return { reason: sealedReason ? openContent(sealedReason).toString('utf8') : null }
  }

  async declareGroup(ctx: HttpContext) {
    const {
      groupId,
      escortIds,
      isUrgent = false,
      ...period
    } = await ctx.request.validateUsing(outingValidator)
    const { id, alreadyAway } = await changeOuting(ctx, undefined, (outings) =>
      outings.declare(groupId, period, isUrgent, escortIds)
    )
    return { id, alreadyAway }
  }

  async previewGroup(ctx: HttpContext) {
    const { groupId, escortIds, isUrgent, ...period } =
      await ctx.request.validateUsing(outingValidator)
    ctx.showsNobody()
    const trx = await db.transaction()
    try {
      const outing = { groupId, period, escortIds }
      const found = await previewOuting(ctx.signedIn.rights, outing, trx)
      const { ids, cancelledIds, leftIds, alreadyAway } = found
      const read = (known: string[]) =>
        withDetails(Occurrence.query({ client: trx }).whereIn('id', known))
      const lessons = await read(ids)
      const left = await read(leftIds)
      return {
        alreadyAway,
        left: left.map(describeLesson),
        lessons: lessons.map((one) => ({
          ...describeLesson(one),
          isCancelled: cancelledIds.includes(one.id),
        })),
      }
    } finally {
      await trx.rollback()
    }
  }

  /**
   * Says which lessons could not come back.
   */
  async removeGroup(ctx: HttpContext) {
    const { params, isUrgent } = await ctx.request.validateUsing(outingEndValidator)
    const { keptCancelled } = await changeOuting(ctx, params.id, (outings) =>
      outings.remove(params.id, isUrgent)
    )
    return { keptCancelled }
  }
}
