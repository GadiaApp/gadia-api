import type { HttpContext } from '@adonisjs/core/http'
import { GroupNotFound } from '#exceptions/rights_exceptions'
import { LastingGain } from '#exceptions/structure_exceptions'
import EnrolmentManager from '#services/enrolment_manager'
import GroupDirectory from '#services/group_directory'
import { changePeople } from '#services/managed_change'
import { classChangeValidator, enrolmentValidator, leavingValidator } from '#validators/classes'
import { idValidator } from '#validators/id'

export default class EnrolmentsController {
  async unplaced({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const { pupils, grants } = await new GroupDirectory(signedIn.rights).unplaced(params.id)
    accessed({ kind: 'list', id: null }, grants)
    return pupils
  }

  async enrol(ctx: HttpContext) {
    const { params, pupilIds, from } = await ctx.request.validateUsing(enrolmentValidator)
    return this.change(ctx, (enrolments) => enrolments.enrol(params.id, pupilIds, from))
  }

  async remove(ctx: HttpContext) {
    const { params, pupilIds, on } = await ctx.request.validateUsing(leavingValidator)
    return this.change(ctx, (enrolments) => enrolments.remove(params.id, pupilIds, on))
  }

  async changeClass(ctx: HttpContext) {
    const { fromId, toId, pupilIds, on } = await ctx.request.validateUsing(classChangeValidator)
    return this.change(ctx, (enrolments) => enrolments.changeClass(fromId, toId, pupilIds, on))
  }

  private async change(ctx: HttpContext, apply: (enrolments: EnrolmentManager) => Promise<void>) {
    try {
      await changePeople(ctx, (trx) =>
        apply(
          new EnrolmentManager(ctx.signedIn.rights, trx, (target, grants) =>
            ctx.changed(trx, target, grants)
          )
        )
      )
    } catch (error) {
      if (error instanceof GroupNotFound) ctx.accessed({ kind: 'group', id: error.groupId }, [])
      if (error instanceof LastingGain) ctx.accessed({ kind: 'group', id: error.targetId }, [])
      throw error
    }
    return null
  }
}
