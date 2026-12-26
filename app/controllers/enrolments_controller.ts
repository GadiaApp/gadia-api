import type { HttpContext } from '@adonisjs/core/http'
import { GroupNotFound } from '#exceptions/rights_exceptions'
import { LastingGain } from '#exceptions/structure_exceptions'
import EnrolmentManager from '#services/enrolment_manager'
import GroupDirectory from '#services/group_directory'
import { changePeople } from '#services/managed_change'
import PupilCreation from '#services/pupil_creation'
import { readPlacements } from '#services/year_placements'
import {
  classChangeValidator,
  departureValidator,
  enrolmentValidator,
  leavingValidator,
  pupilListValidator,
} from '#validators/classes'
import { idValidator } from '#validators/id'
import { newPupilValidator } from '#validators/people'

export default class EnrolmentsController {
  async unplaced({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const { pupils, grants } = await new GroupDirectory(signedIn.rights).unplaced(params.id)
    accessed({ kind: 'list', id: null }, grants)
    return pupils
  }

  async placements({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    accessed({ kind: 'list', id: null }, rights.of('pupil.enrol'))
    return readPlacements(params.id, rights)
  }

  async enrol(ctx: HttpContext) {
    const { params, pupilIds, from } = await ctx.request.validateUsing(enrolmentValidator)
    return this.change(ctx, (enrolments) => enrolments.enrol(params.id, pupilIds, from))
  }

  async create(ctx: HttpContext) {
    const {
      params,
      person,
      from,
      notThese = [],
    } = await ctx.request.validateUsing(newPupilValidator)
    return this.attempt(ctx, () =>
      changePeople(ctx, (trx) =>
        new PupilCreation(ctx.signedIn.rights, trx, {
          log: (target, grants) => ctx.changed(trx, target, grants),
          shows: (grants) => ctx.accessed({ kind: 'list', id: null }, grants),
        }).create({ classId: params.id, person, from, notThese })
      )
    )
  }

  async remove(ctx: HttpContext) {
    const { params, pupilIds, on } = await ctx.request.validateUsing(leavingValidator)
    return this.change(ctx, (enrolments) => enrolments.remove(params.id, pupilIds, on))
  }

  async changeClass(ctx: HttpContext) {
    const { fromId, toId, pupilIds, on } = await ctx.request.validateUsing(classChangeValidator)
    return this.change(ctx, (enrolments) => enrolments.changeClass(fromId, toId, pupilIds, on))
  }

  async depart(ctx: HttpContext) {
    const { pupilIds, lastDay } = await ctx.request.validateUsing(departureValidator)
    return this.change(ctx, (enrolments) => enrolments.depart(pupilIds, lastDay))
  }

  async cancelDeparture(ctx: HttpContext) {
    const { pupilIds } = await ctx.request.validateUsing(pupilListValidator)
    return this.change(ctx, (enrolments) => enrolments.cancelDeparture(pupilIds))
  }

  private async change(ctx: HttpContext, apply: (enrolments: EnrolmentManager) => Promise<void>) {
    await this.attempt(ctx, () =>
      changePeople(ctx, (trx) =>
        apply(
          new EnrolmentManager(ctx.signedIn.rights, trx, (target, grants) =>
            ctx.changed(trx, target, grants)
          )
        )
      )
    )
    return null
  }

  /**
   * Logs the refusals about a class or a group.
   */
  private async attempt<Result>(ctx: HttpContext, run: () => Promise<Result>) {
    try {
      return await run()
    } catch (error) {
      if (error instanceof GroupNotFound) ctx.accessed({ kind: 'group', id: error.groupId }, [])
      if (error instanceof LastingGain) ctx.accessed({ kind: 'group', id: error.targetId }, [])
      throw error
    }
  }
}
