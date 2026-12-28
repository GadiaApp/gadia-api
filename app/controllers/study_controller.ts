import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { Grant } from '#contracts/rights'
import { changeStructure } from '#services/structure_change'
import { searchAtGate } from '#services/study/gate'
import { changeLeaveRules, listLeaveRules } from '#services/study/leave_rules'
import { readStudyCall, readStudyDay, writeStudyCall } from '#services/study/study_calls'
import { idValidator } from '#validators/id'
import {
  gateValidator,
  leaveRulesValidator,
  studyDayValidator,
  studyListValidator,
  studyPeriodValidator,
} from '#validators/study'

const LIST = { kind: 'list', id: null } as const

/**
 * The pupils without a lesson: who waits for them, and who lets them out
 */
export default class StudyController {
  async day({ request, signedIn, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(studyDayValidator)
    const { content } = await readStudyDay(params.day, signedIn.rights, db.connection())
    showsNobody()
    return content
  }

  async show({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(studyPeriodValidator)
    const { content, grants } = await readStudyCall(params, signedIn.rights, db.connection())
    accessed(LIST, grants)
    return content
  }

  async write(ctx: HttpContext) {
    const { params, ...list } = await ctx.request.validateUsing(studyListValidator)
    const { rights } = ctx.signedIn
    let used: Grant[] = []
    await changeStructure(
      ctx,
      async (trx) => {
        const { grants } = await writeStudyCall(params, list, rights, trx)
        used = grants
        return { id: null }
      },
      undefined,
      { action: 'attendance.study', kind: 'list', grants: () => used }
    )
    return null
  }

  async gate({ request, signedIn, accessed }: HttpContext) {
    const { name } = await request.validateUsing(gateValidator)
    const content = await searchAtGate(name, db.connection())
    accessed(LIST, signedIn.rights.of('attendance.study').slice(0, 1))
    return content
  }

  async rules({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const { content, grants } = await listLeaveRules(params.id, signedIn.rights, db.connection())
    accessed({ kind: 'group', id: params.id }, grants)
    return content
  }

  /**
   * Leaves one line in the log for each pupil
   */
  async changeRules(ctx: HttpContext) {
    const { pupilIds, ...values } = await ctx.request.validateUsing(leaveRulesValidator)
    const [first, ...others] = pupilIds.toSorted()
    let used = new Map<string, Grant>()
    await changeStructure(
      ctx,
      async (trx) => {
        used = await changeLeaveRules([first, ...others], values, ctx.signedIn.rights, trx)
        for (const id of others) await ctx.changed(trx, { kind: 'pupil', id }, [used.get(id)!])
        return { id: first }
      },
      undefined,
      { action: 'attendance.handle', kind: 'pupil', grants: () => [used.get(first)!] }
    )
    return null
  }
}
